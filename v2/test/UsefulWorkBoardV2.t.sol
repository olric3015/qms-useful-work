// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {UsefulWorkBoardV2 as Board} from "../src/UsefulWorkBoardV2.sol";

contract ReentrantAccount {
    Board private immutable board;
    uint256 private otherJob;
    bool private attacked;
    bytes public withdrawError;
    bytes public finalizeError;

    constructor(Board board_) payable {
        board = board_;
    }

    function commit(uint256 jobId, bytes32 h, uint256 bond) external {
        board.commit{value: bond}(jobId, h);
    }

    function reveal(uint256 jobId, uint256 bits, bytes32 salt) external {
        board.reveal(jobId, bits, salt);
    }

    function attack(uint256 otherJob_) external {
        otherJob = otherJob_;
        board.withdraw();
    }

    receive() external payable {
        if (attacked) return;
        attacked = true;
        (, withdrawError) = address(board).call(abi.encodeCall(board.withdraw, ()));
        (, finalizeError) = address(board).call(abi.encodeCall(board.finalize, (otherJob)));
    }
}

contract RejectingClient {
    function post(Board board, bytes calldata q, uint64 commitDeadline, uint64 revealDeadline) external payable {
        board.postJob{value: msg.value}(q, 2, commitDeadline, revealDeadline, 0, 0, "");
    }

    function withdraw(Board board) external {
        board.withdraw();
    }
}

contract UsefulWorkBoardV2Test is Test {
    uint256 private constant REWARD = 1 ether;
    uint256 private constant BOND = 0.1 ether;
    bytes32 private constant SALT = keccak256("salt");
    /// Energies by bits: 00 -> 0, 01 -> -1, 10 -> -1, 11 -> 1
    bytes private constant SMALL_Q = hex"ffffffff00000003ffffffff";

    Board private board;
    uint8 private maxN;
    address private client = makeAddr("client");
    address private alice = makeAddr("alice");
    address private bob = makeAddr("bob");
    address private carol = makeAddr("carol");
    uint64 private commitDeadline;
    uint64 private revealDeadline;

    function setUp() public {
        board = new Board();
        maxN = board.MAX_N();
        vm.deal(client, 100 ether);
        vm.deal(alice, 1 ether);
        vm.deal(bob, 1 ether);
        vm.deal(carol, 1 ether);
        commitDeadline = uint64(block.timestamp + 1 hours);
        revealDeadline = commitDeadline + 1 hours;
    }

    // --- helpers ---

    function _post(bytes memory q, uint8 n) private returns (uint256) {
        vm.prank(client);
        return board.postJob{value: REWARD}(q, n, commitDeadline, revealDeadline, BOND, 0, "");
    }

    function _post() private returns (uint256) {
        return _post(SMALL_Q, 2);
    }

    function _hash(uint256 jobId, uint256 bits, address solver) private pure returns (bytes32) {
        return keccak256(abi.encode(jobId, bits, SALT, solver));
    }

    function _commit(address solver, uint256 jobId, uint256 bits) private {
        vm.prank(solver);
        board.commit{value: BOND}(jobId, _hash(jobId, bits, solver));
    }

    function _reveal(address solver, uint256 jobId, uint256 bits) private {
        vm.prank(solver);
        board.reveal(jobId, bits, SALT);
    }

    function _assertBest(uint256 jobId, address solver, int256 energy, uint256 bits) private view {
        (address s, int256 e, uint256 b) = board.bestOf(jobId);
        assertEq(s, solver);
        assertEq(e, energy);
        assertEq(b, bits);
    }

    function _randomQ(uint256 seed, uint256 n) private pure returns (bytes memory q) {
        q = new bytes(2 * n * (n + 1));
        for (uint256 i; i < q.length; i += 32) {
            bytes32 word = keccak256(abi.encode(seed, i));
            for (uint256 b; b < 32 && i + b < q.length; ++b) q[i + b] = word[b];
        }
    }

    /// Reads coefficient `index` byte by byte.
    function _coefficient(bytes memory q, uint256 index) private pure returns (int256) {
        uint32 raw;
        for (uint256 b; b < 4; ++b) raw = (raw << 8) | uint8(q[4 * index + b]);
        return int256(int32(raw));
    }

    /// Straight from the definition: every pair i <= j, in storage order.
    function _naiveEnergy(bytes memory q, uint256 n, uint256 bits) private pure returns (int256 energy) {
        uint256 index;
        for (uint256 i; i < n; ++i) {
            for (uint256 j = i; j < n; ++j) {
                if ((bits >> i) & 1 == 1 && (bits >> j) & 1 == 1) energy += _coefficient(q, index);
                ++index;
            }
        }
    }

    // --- energy ---

    function testFuzz_energyMatchesNaive(uint256 seed, uint8 nSeed, uint256 bits) public {
        uint8 n = uint8(bound(nSeed, 2, maxN));
        bits &= (uint256(1) << n) - 1;
        bytes memory q = _randomQ(seed, n);
        assertEq(board.energyOf(_post(q, n), bits), _naiveEnergy(q, n, bits));
    }

    function testFuzz_energyMatchesNaiveAtMaxN(uint256 seed, uint256 bits) public {
        bits &= (uint256(1) << maxN) - 1;
        bytes memory q = _randomQ(seed, maxN);
        uint256 jobId = _post(q, maxN);
        assertEq(board.energyOf(jobId, bits), _naiveEnergy(q, maxN, bits));
        assertEq(board.getJob(jobId).packedQ, q);
    }

    /// A border falls inside a coefficient, because 24575 is not a multiple of 4. Isolates every
    /// coefficient of each row that crosses one: E(i,j) - E(i) - E(j) = q[i][j].
    function test_everyCoefficientInRowsCrossingChunkBorders() public {
        bytes memory q = _randomQ(1, maxN);
        uint256 jobId = _post(q, maxN);
        uint256 crossings;
        uint256 index;
        for (uint256 i; i < maxN; ++i) {
            uint256 length = maxN - i;
            if ((4 * index) / 24_575 != (4 * (index + length) - 1) / 24_575) {
                ++crossings;
                int256 ei = board.energyOf(jobId, 1 << i);
                assertEq(ei, _coefficient(q, index));
                for (uint256 j = i + 1; j < maxN; ++j) {
                    int256 pair = board.energyOf(jobId, (1 << i) | (1 << j)) - ei - board.energyOf(jobId, 1 << j);
                    assertEq(pair, _coefficient(q, index + j - i));
                }
            }
            index += length;
        }
        assertEq(crossings, (q.length - 1) / 24_575);
        assertGt(crossings, 0);
    }

    function test_energyMatchesOffChainHelper() public {
        string memory json = vm.readFile("test/fixtures/qubos.json");
        uint256 count = vm.parseJsonUint(json, ".count");
        assertGt(count, 0);
        for (uint256 c; c < count; ++c) {
            string memory key = string.concat(".cases[", vm.toString(c), "]");
            uint8 n = uint8(vm.parseJsonUint(json, string.concat(key, ".n")));
            uint256 jobId = _post(vm.parseJsonBytes(json, string.concat(key, ".packedQ")), n);
            uint256[] memory bits = vm.parseJsonUintArray(json, string.concat(key, ".bits"));
            int256[] memory energies = vm.parseJsonIntArray(json, string.concat(key, ".energies"));
            assertEq(bits.length, energies.length);
            for (uint256 i; i < bits.length; ++i) assertEq(board.energyOf(jobId, bits[i]), energies[i]);
        }
    }

    // --- postJob ---

    function test_postJobStoresAndEmits() public {
        vm.expectEmit(address(board));
        emit Board.JobPosted(0, client, 2, 1, REWARD, BOND, commitDeadline, revealDeadline, "meta");
        vm.prank(client);
        uint256 jobId = board.postJob{value: REWARD}(SMALL_Q, 2, commitDeadline, revealDeadline, BOND, 1, "meta");

        Board.JobView memory job = board.getJob(jobId);
        assertEq(job.client, client);
        assertEq(job.n, 2);
        assertEq(job.kind, 1);
        assertEq(job.commitDeadline, commitDeadline);
        assertEq(job.revealDeadline, revealDeadline);
        assertEq(job.reward, REWARD);
        assertEq(job.bond, BOND);
        assertEq(job.packedQ, SMALL_Q);
        assertFalse(job.finalized);
        assertEq(board.jobCount(), 1);
        _assertBest(jobId, address(0), 0, 0);
    }

    function _expectPostRevert(bytes4 err, bytes memory q, uint8 n, uint64 c, uint64 r, uint8 kind, bytes memory meta)
        private
    {
        vm.expectRevert(err);
        board.postJob{value: 1}(q, n, c, r, BOND, kind, meta);
    }

    function test_postJobRejectsBadInput() public {
        (uint64 c, uint64 r) = (commitDeadline, revealDeadline);
        uint64 nowTs = uint64(block.timestamp);
        _expectPostRevert(Board.InvalidMatrixLength.selector, new bytes(11), 2, c, r, 0, "");
        _expectPostRevert(Board.InvalidMatrixLength.selector, new bytes(13), 2, c, r, 0, "");
        _expectPostRevert(Board.InvalidMatrixLength.selector, new bytes(16), 2, c, r, 0, "");
        _expectPostRevert(Board.InvalidMatrixLength.selector, "", 2, c, r, 0, "");
        _expectPostRevert(Board.InvalidN.selector, "", 0, c, r, 0, "");
        _expectPostRevert(Board.InvalidN.selector, new bytes(4), 1, c, r, 0, "");
        uint256 big = uint256(maxN) + 1;
        _expectPostRevert(Board.InvalidN.selector, new bytes(2 * big * (big + 1)), uint8(big), c, r, 0, "");
        _expectPostRevert(Board.InvalidKind.selector, SMALL_Q, 2, c, r, 3, "");
        _expectPostRevert(Board.InvalidDeadlines.selector, SMALL_Q, 2, nowTs, r, 0, "");
        _expectPostRevert(Board.InvalidDeadlines.selector, SMALL_Q, 2, c, c, 0, "");
        _expectPostRevert(Board.InvalidDeadlines.selector, SMALL_Q, 2, r, c, 0, "");
        _expectPostRevert(Board.MetaTooLong.selector, SMALL_Q, 2, c, r, 0, new bytes(4097));

        vm.expectRevert(Board.NoReward.selector);
        board.postJob(SMALL_Q, 2, c, r, BOND, 0, "");

        board.postJob{value: 1}(SMALL_Q, 2, nowTs + 1, nowTs + 2, BOND, 2, new bytes(4096)); // all at the limit
    }

    function test_unknownJob() public {
        bytes4 err = Board.UnknownJob.selector;
        vm.expectRevert(err);
        board.commit(0, 0);
        vm.expectRevert(err);
        board.reveal(0, 0, 0);
        vm.expectRevert(err);
        board.finalize(0);
        vm.expectRevert(err);
        board.getJob(0);
        vm.expectRevert(err);
        board.energyOf(0, 0);
        vm.expectRevert(err);
        board.bestOf(0);
    }

    // --- commit ---

    function test_commitChecks() public {
        uint256 jobId = _post();
        vm.startPrank(alice);
        vm.expectRevert(Board.WrongBond.selector);
        board.commit{value: BOND - 1}(jobId, 0);
        vm.expectRevert(Board.WrongBond.selector);
        board.commit{value: BOND + 1}(jobId, 0);

        vm.warp(commitDeadline - 1);
        vm.expectEmit(address(board));
        emit Board.Committed(jobId, alice, 1, keccak256("h"));
        board.commit{value: BOND}(jobId, keccak256("h"));
        vm.expectRevert(Board.AlreadyCommitted.selector);
        board.commit{value: BOND}(jobId, keccak256("h2"));
        vm.stopPrank();

        vm.warp(commitDeadline);
        vm.expectRevert(Board.CommitPhaseOver.selector);
        vm.prank(bob);
        board.commit{value: BOND}(jobId, 0);
    }

    // --- reveal ---

    function test_revealTiming() public {
        uint256 jobId = _post();
        _commit(alice, jobId, 1);
        _commit(bob, jobId, 1);

        vm.warp(commitDeadline - 1);
        vm.expectRevert(Board.NotRevealPhase.selector);
        _reveal(alice, jobId, 1);
        vm.warp(commitDeadline);
        _reveal(alice, jobId, 1);
        vm.warp(revealDeadline);
        vm.expectRevert(Board.NotRevealPhase.selector);
        _reveal(bob, jobId, 1);
    }

    function test_revealRequiresOwnMatchingCommit() public {
        uint256 jobId = _post();
        _commit(alice, jobId, 1);
        vm.prank(bob);
        board.commit{value: BOND}(jobId, _hash(jobId, 1, alice)); // copies Alice's hash
        vm.warp(commitDeadline);

        vm.expectRevert(Board.HashMismatch.selector);
        vm.prank(alice);
        board.reveal(jobId, 1, keccak256("wrong salt"));
        vm.expectRevert(Board.HashMismatch.selector);
        _reveal(alice, jobId, 2);
        vm.expectRevert(Board.HashMismatch.selector);
        _reveal(bob, jobId, 1); // the hash is bound to Alice's address
        vm.expectRevert(Board.NoCommitment.selector);
        _reveal(carol, jobId, 1);

        _reveal(alice, jobId, 1);
        assertEq(board.creditOf(alice), BOND);
        vm.expectRevert(Board.AlreadyRevealed.selector);
        _reveal(alice, jobId, 1);
        assertEq(board.creditOf(alice), BOND);
    }

    function test_hashIsBoundToJob() public {
        uint256 first = _post();
        uint256 second = _post();
        vm.prank(alice);
        board.commit{value: BOND}(second, _hash(first, 1, alice));
        vm.warp(commitDeadline);
        vm.expectRevert(Board.HashMismatch.selector);
        _reveal(alice, second, 1);
    }

    function test_bitsBeyondNAreRejected() public {
        uint256 jobId = _post();
        _commit(alice, jobId, 4);
        _commit(bob, jobId, 1 | (1 << 255));
        vm.warp(commitDeadline);
        vm.expectRevert(Board.InvalidBits.selector);
        _reveal(alice, jobId, 4);
        vm.expectRevert(Board.InvalidBits.selector);
        _reveal(bob, jobId, 1 | (1 << 255));
        vm.expectRevert(Board.InvalidBits.selector);
        board.energyOf(jobId, 4);
        assertEq(board.creditOf(alice), 0);
    }

    function test_tracksLowestEnergy() public {
        uint256 jobId = _post();
        _commit(alice, jobId, 3);
        _commit(bob, jobId, 1);
        _commit(carol, jobId, 0);
        vm.warp(commitDeadline);

        vm.expectEmit(address(board));
        emit Board.Revealed(jobId, alice, 1, 3, 1, true); // counts despite its positive energy
        _reveal(alice, jobId, 3);
        _reveal(bob, jobId, 1);
        _assertBest(jobId, bob, -1, 1);
        vm.expectEmit(address(board));
        emit Board.Revealed(jobId, carol, 3, 0, 0, false);
        _reveal(carol, jobId, 0);
        _assertBest(jobId, bob, -1, 1);
    }

    function test_tieGoesToEarlierCommitInAnyRevealOrder() public {
        uint256 jobId = _post();
        _commit(alice, jobId, 1);
        _commit(bob, jobId, 2); // same energy, different bits
        _commit(carol, jobId, 1);
        vm.warp(commitDeadline);
        _reveal(bob, jobId, 2);
        _reveal(carol, jobId, 1);
        _assertBest(jobId, bob, -1, 2);
        _reveal(alice, jobId, 1);
        _assertBest(jobId, alice, -1, 1);
    }

    // --- finalize and withdraw ---

    function test_winnerGetsRewardAndForfeitedBonds() public {
        uint256 jobId = _post();
        _commit(alice, jobId, 0);
        _commit(bob, jobId, 1);
        _commit(carol, jobId, 1); // never reveals
        vm.warp(commitDeadline);
        _reveal(alice, jobId, 0);
        _reveal(bob, jobId, 1);

        vm.warp(revealDeadline - 1);
        vm.expectRevert(Board.RevealPhaseNotOver.selector);
        board.finalize(jobId);

        vm.warp(revealDeadline);
        vm.expectEmit(address(board));
        emit Board.Finalized(jobId, bob, REWARD, BOND);
        board.finalize(jobId); // called by a third party
        assertEq(board.creditOf(alice), BOND);
        assertEq(board.creditOf(bob), REWARD + 2 * BOND);
        assertEq(board.creditOf(carol), 0);
        assertTrue(board.getJob(jobId).finalized);
        vm.expectRevert(Board.AlreadyFinalized.selector);
        board.finalize(jobId);

        vm.expectEmit(address(board));
        emit Board.Withdrawn(bob, REWARD + 2 * BOND);
        vm.prank(bob);
        board.withdraw();
        assertEq(bob.balance, 1 ether + REWARD + BOND);
        vm.expectRevert(Board.NothingToWithdraw.selector);
        vm.prank(bob);
        board.withdraw();
        vm.prank(alice);
        board.withdraw();
        assertEq(address(board).balance, 0);
    }

    function test_nobodyReveals() public {
        uint256 jobId = _post();
        _commit(alice, jobId, 1);
        _commit(bob, jobId, 1);
        vm.warp(revealDeadline);
        vm.expectEmit(address(board));
        emit Board.Finalized(jobId, client, REWARD, 2 * BOND);
        board.finalize(jobId);
        assertEq(board.creditOf(client), REWARD + 2 * BOND);
    }

    function test_nobodyCommits() public {
        uint256 jobId = _post();
        vm.warp(revealDeadline);
        board.finalize(jobId);
        vm.prank(client);
        board.withdraw();
        assertEq(client.balance, 100 ether);
    }

    function test_reentrancyOnWithdraw() public {
        uint256 jobId = _post();
        uint256 otherJob = _post(); // can be finalized, so only the guard can stop that call
        ReentrantAccount attacker = new ReentrantAccount{value: BOND}(board);
        attacker.commit(jobId, _hash(jobId, 1, address(attacker)), BOND);
        vm.warp(commitDeadline);
        attacker.reveal(jobId, 1, SALT);
        vm.warp(revealDeadline);
        board.finalize(jobId);

        attacker.attack(otherJob);
        assertEq(address(attacker).balance, REWARD + BOND);
        assertEq(address(board).balance, REWARD);
        bytes memory expected = abi.encodeWithSelector(Board.Reentrancy.selector);
        assertEq(attacker.withdrawError(), expected);
        assertEq(attacker.finalizeError(), expected);
        board.finalize(otherJob); // the guard was released
    }

    /// An account that rejects payment only blocks its own withdrawal.
    function test_rejectedPaymentKeepsCredit() public {
        RejectingClient rejecting = new RejectingClient();
        rejecting.post{value: 1 ether}(board, SMALL_Q, commitDeadline, revealDeadline);
        vm.warp(revealDeadline);
        board.finalize(0);
        vm.expectRevert(Board.PaymentFailed.selector);
        rejecting.withdraw(board);
        assertEq(board.creditOf(address(rejecting)), 1 ether);
    }

    function test_contractAcceptsNoPlainTransfers() public {
        (bool ok,) = address(board).call{value: 1}("");
        assertFalse(ok);
        (ok,) = address(board).call(hex"12345678");
        assertFalse(ok);
    }
}
