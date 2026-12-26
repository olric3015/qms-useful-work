// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {UsefulWorkBoardV2 as Board} from "../src/UsefulWorkBoardV2.sol";

/// Performs random valid actions by a few actors, over several overlapping jobs.
contract Handler is Test {
    Board public immutable board;
    address[] public actors;
    mapping(uint256 jobId => mapping(address => bool)) private committed;
    mapping(uint256 jobId => mapping(address => bool)) private revealed;
    uint256 public finalizedJobs;
    uint256 public reveals;
    uint256 public withdrawals;

    constructor(Board board_) {
        board = board_;
        for (uint256 i; i < 4; ++i) {
            actors.push(makeAddr(string(abi.encode(i))));
            vm.deal(actors[i], 1000 ether);
        }
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function _bits(uint256 jobId, address actor) private pure returns (uint256) {
        return uint256(keccak256(abi.encode(jobId, actor))) % 4;
    }

    function _pick(uint256 seed) private view returns (uint256 jobId, Board.JobView memory job, bool exists) {
        uint256 count = board.jobCount();
        if (count == 0) return (0, job, false);
        jobId = seed % count;
        return (jobId, board.getJob(jobId), true);
    }

    function post(uint256 actor, uint256 reward, uint256 bond, uint8 commitTime, uint8 revealTime) external {
        uint64 c = uint64(block.timestamp) + 1 + commitTime;
        vm.prank(actors[actor % actors.length]);
        board.postJob{value: bound(reward, 1, 1 ether)}(
            hex"ffffffff00000003ffffffff", 2, c, c + 1 + revealTime, bound(bond, 0, 1 ether), 0, ""
        );
    }

    function commit(uint256 seed, uint256 actorSeed) external {
        (uint256 jobId, Board.JobView memory job, bool exists) = _pick(seed);
        address actor = actors[actorSeed % actors.length];
        if (!exists || block.timestamp >= job.commitDeadline || committed[jobId][actor]) return;
        if (actor.balance < job.bond) return;
        committed[jobId][actor] = true;
        vm.prank(actor);
        board.commit{value: job.bond}(jobId, keccak256(abi.encode(jobId, _bits(jobId, actor), bytes32(0), actor)));
    }

    function reveal(uint256 seed, uint256 actorSeed) external {
        (uint256 jobId, Board.JobView memory job, bool exists) = _pick(seed);
        address actor = actors[actorSeed % actors.length];
        if (!exists || !committed[jobId][actor] || revealed[jobId][actor]) return;
        if (block.timestamp < job.commitDeadline || block.timestamp >= job.revealDeadline) return;
        revealed[jobId][actor] = true;
        ++reveals;
        vm.prank(actor);
        board.reveal(jobId, _bits(jobId, actor), 0);
    }

    function finalize(uint256 seed) external {
        (uint256 jobId, Board.JobView memory job, bool exists) = _pick(seed);
        if (!exists || job.finalized || block.timestamp < job.revealDeadline) return;
        ++finalizedJobs;
        board.finalize(jobId);
    }

    function withdraw(uint256 actorSeed) external {
        address actor = actors[actorSeed % actors.length];
        if (board.creditOf(actor) == 0) return;
        ++withdrawals;
        vm.prank(actor);
        board.withdraw();
    }

    function warp(uint8 time) external {
        vm.warp(block.timestamp + time);
    }
}

contract SolvencyTest is Test {
    Board private board;
    Handler private handler;

    function setUp() public {
        board = new Board();
        handler = new Handler(board);
        targetContract(address(handler));
    }

    /// Balance = all credits + rewards and unrevealed bonds of jobs that are not finalized.
    function invariant_balanceEqualsCreditsPlusOpenFunds() public view {
        uint256 owed;
        for (uint256 i; i < handler.actorCount(); ++i) owed += board.creditOf(handler.actors(i));
        for (uint256 id; id < board.jobCount(); ++id) {
            Board.JobView memory job = board.getJob(id);
            if (!job.finalized) owed += job.reward + job.bond * (job.commits - job.reveals);
        }
        assertEq(address(board).balance, owed);
    }

    /// Fixed walk through every action, so the invariant is known to cover full job lifecycles.
    function test_handlerReachesEveryAction() public {
        for (uint256 j; j < 3; ++j) handler.post(j, 1 ether, 0.5 ether, 10, 10);
        for (uint256 j; j < 3; ++j) for (uint256 a; a < 4; ++a) handler.commit(j, a);
        invariant_balanceEqualsCreditsPlusOpenFunds();
        handler.warp(11);
        for (uint256 a; a < 3; ++a) handler.reveal(0, a);
        handler.reveal(1, 0);
        invariant_balanceEqualsCreditsPlusOpenFunds();
        handler.withdraw(0);
        invariant_balanceEqualsCreditsPlusOpenFunds();
        handler.warp(11);
        for (uint256 j; j < 3; ++j) {
            handler.finalize(j);
            invariant_balanceEqualsCreditsPlusOpenFunds();
        }
        for (uint256 a; a < 4; ++a) handler.withdraw(a);
        assertEq(handler.reveals(), 4);
        assertEq(handler.finalizedJobs(), 3);
        assertGt(handler.withdrawals(), 2);
        assertEq(address(board).balance, 0);
    }
}
