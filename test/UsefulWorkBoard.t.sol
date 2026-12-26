// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {UsefulWorkBoard} from "../src/UsefulWorkBoard.sol";

contract ReentrantSolver {
    UsefulWorkBoard private immutable board;
    uint256 private otherJob;
    uint256 public received;
    bytes public sameJobError;
    bytes public otherJobError;
    uint256 private jobId;

    constructor(UsefulWorkBoard board_) {
        board = board_;
    }

    function submit(uint256 jobId_, uint256 otherJob_, uint256 bits) external {
        jobId = jobId_;
        otherJob = otherJob_;
        board.submit(jobId_, bits);
        board.submit(otherJob_, bits);
    }

    receive() external payable {
        received += msg.value;
        if (received > msg.value) return; // only attack on the first payment
        (, sameJobError) = address(board).call(abi.encodeCall(board.settle, (jobId)));
        (, otherJobError) = address(board).call(abi.encodeCall(board.settle, (otherJob)));
    }
}

contract RejectingSolver {
    function submit(UsefulWorkBoard board, uint256 jobId, uint256 bits) external {
        board.submit(jobId, bits);
    }
}

contract UsefulWorkBoardTest is Test {
    UsefulWorkBoard private board;
    address private client = makeAddr("client");
    address private alice = makeAddr("alice");
    address private bob = makeAddr("bob");
    address private anyone = makeAddr("anyone");
    uint64 private deadline;

    function setUp() public {
        board = new UsefulWorkBoard();
        vm.deal(client, 100 ether);
        deadline = uint64(block.timestamp + 1 hours);
    }

    /// Energies by bits: 00 -> 0, 01 -> -1, 10 -> -1, 11 -> 1
    function _smallQ() private pure returns (int256[] memory q) {
        q = new int256[](3);
        (q[0], q[1], q[2]) = (int256(-1), int256(3), int256(-1));
    }

    function _post() private returns (uint256) {
        vm.prank(client);
        return board.postJob{value: 1 ether}(_smallQ(), 2, deadline);
    }

    function _submit(address solver, uint256 jobId, uint256 bits) private {
        vm.prank(solver);
        board.submit(jobId, bits);
    }

    function _assertBest(uint256 jobId, address solver, int256 energy, uint256 bits) private view {
        (address s, int256 e, uint256 b) = board.bestOf(jobId);
        assertEq(s, solver);
        assertEq(e, energy);
        assertEq(b, bits);
    }

    // --- energy ---

    function test_energyMatchesOffChainHelper() public {
        string memory json = vm.readFile("test/fixtures/qubos.json");
        uint256 count = vm.parseJsonUint(json, ".count");
        assertGt(count, 0);
        for (uint256 c; c < count; ++c) {
            string memory key = string.concat(".cases[", vm.toString(c), "]");
            int256[] memory q = vm.parseJsonIntArray(json, string.concat(key, ".q"));
            uint256[] memory bits = vm.parseJsonUintArray(json, string.concat(key, ".bits"));
            int256[] memory energies = vm.parseJsonIntArray(json, string.concat(key, ".energies"));
            uint8 n = uint8(vm.parseJsonUint(json, string.concat(key, ".n")));

            vm.prank(client);
            uint256 jobId = board.postJob{value: 1}(q, n, deadline);
            for (uint256 i; i < bits.length; ++i) {
                assertEq(board.energyOf(jobId, bits[i]), energies[i]);
            }
        }
    }

    function test_energyDoesNotOverflowAtExtremes() public {
        int256[] memory q = new int256[](666);
        for (uint256 i; i < 666; ++i) q[i] = type(int128).min;
        uint256 jobId = board.postJob{value: 1}(q, 36, deadline);
        assertEq(board.energyOf(jobId, (1 << 36) - 1), int256(type(int128).min) * 666);
    }

    // --- postJob ---

    function test_postJobStoresJobAndEmits() public {
        vm.expectEmit(address(board));
        emit UsefulWorkBoard.JobPosted(0, client, 2, deadline, 1 ether);
        uint256 jobId = _post();

        (address c, uint8 n, uint64 d, uint256 reward, bool settled, int256[] memory q) = board.getJob(jobId);
        assertEq(c, client);
        assertEq(n, 2);
        assertEq(d, deadline);
        assertEq(reward, 1 ether);
        assertFalse(settled);
        assertEq(q, _smallQ());
        assertEq(board.jobCount(), 1);
        assertEq(address(board).balance, 1 ether);
        _assertBest(jobId, address(0), 0, 0);
    }

    function test_postJobRejectsBadInput() public {
        int256[] memory q = _smallQ();
        vm.expectRevert(UsefulWorkBoard.InvalidSize.selector);
        board.postJob{value: 1}(q, 3, deadline);
        vm.expectRevert(UsefulWorkBoard.InvalidSize.selector);
        board.postJob{value: 1}(new int256[](0), 0, deadline);
        vm.expectRevert(UsefulWorkBoard.InvalidSize.selector);
        board.postJob{value: 1}(new int256[](703), 37, deadline);
        vm.expectRevert(UsefulWorkBoard.InvalidDeadline.selector);
        board.postJob{value: 1}(q, 2, uint64(block.timestamp));
        vm.expectRevert(UsefulWorkBoard.NoReward.selector);
        board.postJob(q, 2, deadline);

        q[1] = int256(type(int128).max) + 1;
        vm.expectRevert(abi.encodeWithSelector(UsefulWorkBoard.CoefficientOutOfRange.selector, 1));
        board.postJob{value: 1}(q, 2, deadline);
    }

    // --- submit ---

    function test_tracksLowestEnergy() public {
        uint256 jobId = _post();

        vm.expectEmit(address(board));
        emit UsefulWorkBoard.Submitted(jobId, alice, 3, 1, true);
        _submit(alice, jobId, 3); // a first submission counts even with positive energy
        _assertBest(jobId, alice, 1, 3);

        _submit(bob, jobId, 1);
        _assertBest(jobId, bob, -1, 1);

        vm.expectEmit(address(board));
        emit UsefulWorkBoard.Submitted(jobId, alice, 0, 0, false);
        _submit(alice, jobId, 0); // worse, so ignored
        _assertBest(jobId, bob, -1, 1);
    }

    function test_tieGoesToEarlierSubmission() public {
        uint256 jobId = _post();
        _submit(alice, jobId, 1);
        _submit(bob, jobId, 2); // same energy, different bits
        _submit(bob, jobId, 1); // same bits
        _assertBest(jobId, alice, -1, 1);
    }

    function test_submitDeadlineBoundary() public {
        uint256 jobId = _post();
        vm.warp(deadline);
        _submit(alice, jobId, 1);
        vm.warp(deadline + 1);
        vm.expectRevert(UsefulWorkBoard.DeadlinePassed.selector);
        _submit(bob, jobId, 1);
    }

    function test_submitRejectsBadBitsAndUnknownJob() public {
        uint256 jobId = _post();
        vm.expectRevert(UsefulWorkBoard.InvalidBits.selector);
        board.submit(jobId, 4);
        vm.expectRevert(UsefulWorkBoard.UnknownJob.selector);
        board.submit(jobId + 1, 0);
    }

    // --- settle ---

    function test_settlePaysWinnerOnce() public {
        uint256 jobId = _post();
        _submit(alice, jobId, 0);
        _submit(bob, jobId, 1);

        vm.warp(deadline);
        vm.expectRevert(UsefulWorkBoard.DeadlineNotReached.selector);
        board.settle(jobId);

        vm.warp(deadline + 1);
        vm.expectEmit(address(board));
        emit UsefulWorkBoard.Settled(jobId, bob, 1 ether, false);
        vm.prank(anyone);
        board.settle(jobId);
        assertEq(bob.balance, 1 ether);
        assertEq(alice.balance, 0);
        assertEq(address(board).balance, 0);

        vm.expectRevert(UsefulWorkBoard.AlreadySettled.selector);
        board.settle(jobId);
    }

    function test_settleRefundsClientWithoutSubmissions() public {
        uint256 jobId = _post();
        assertEq(client.balance, 99 ether);
        vm.warp(deadline + 1);
        vm.expectEmit(address(board));
        emit UsefulWorkBoard.Settled(jobId, client, 1 ether, true);
        vm.prank(anyone);
        board.settle(jobId);
        assertEq(client.balance, 100 ether);
    }

    function test_settleBlocksReentrancy() public {
        uint256 jobId = _post();
        uint256 otherJob = _post(); // settleable too, so only the guard can stop this one
        ReentrantSolver attacker = new ReentrantSolver(board);
        attacker.submit(jobId, otherJob, 1);

        vm.warp(deadline + 1);
        board.settle(jobId);
        assertEq(attacker.received(), 1 ether);
        assertEq(address(board).balance, 1 ether);
        bytes memory expected = abi.encodeWithSelector(UsefulWorkBoard.Reentrancy.selector);
        assertEq(attacker.sameJobError(), expected);
        assertEq(attacker.otherJobError(), expected);

        board.settle(otherJob); // the guard is released afterwards
        assertEq(attacker.received(), 2 ether);
    }

    function test_rejectedPaymentLeavesJobUnsettled() public {
        uint256 jobId = _post();
        new RejectingSolver().submit(board, jobId, 1);
        vm.warp(deadline + 1);
        vm.expectRevert(UsefulWorkBoard.PaymentFailed.selector);
        board.settle(jobId);
        (,,,, bool settled,) = board.getJob(jobId);
        assertFalse(settled);
        assertEq(address(board).balance, 1 ether);
    }
}
