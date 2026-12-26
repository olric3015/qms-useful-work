// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, Vm} from "forge-std/Test.sol";
import {BestKnownBoard} from "../src/BestKnownBoard.sol";

contract BestKnownBoardTest is Test {
    BestKnownBoard private board;
    address private solver = makeAddr("solver");

    function setUp() public {
        board = new BestKnownBoard();
        vm.roll(1000);
    }

    /// Submits words packed by the CLI's code and reads every bit back out of the event.
    function test_packingRoundTripWithCli() public {
        string memory json = vm.readFile("test/fixtures/bits.json");
        uint256 count = vm.parseJsonUint(json, ".count");
        assertGt(count, 0);
        for (uint256 c; c < count; ++c) {
            string memory key = string.concat(".cases[", vm.toString(c), "]");
            bytes memory expected = bytes(vm.parseJsonString(json, string.concat(key, ".bits")));
            uint256[] memory packed = vm.parseJsonUintArray(json, string.concat(key, ".words"));
            assertEq(expected.length, 1024);
            assertEq(packed.length, 4);

            vm.recordLogs();
            board.submit(1, [packed[0], packed[1], packed[2], packed[3]], 0);
            (uint256[4] memory words,) = abi.decode(vm.getRecordedLogs()[0].data, (uint256[4], int256));
            bytes memory actual = new bytes(1024);
            for (uint256 i; i < 1024; ++i) actual[i] = (words[i / 256] >> (i % 256)) & 1 == 1 ? bytes1("1") : bytes1("0");
            assertEq(string(actual), string(expected));
        }
    }

    function testFuzz_eventContent(uint64 qmsBlock, uint256[4] calldata bits, int256 energy) public {
        qmsBlock = uint64(bound(qmsBlock, 0, block.number - 1));
        vm.recordLogs();
        vm.prank(solver);
        board.submit(qmsBlock, bits, energy);

        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1);
        assertEq(logs[0].emitter, address(board));
        assertEq(logs[0].topics.length, 3);
        assertEq(logs[0].topics[0], keccak256("Submitted(uint64,address,uint256[4],int256)"));
        assertEq(logs[0].topics[1], bytes32(uint256(qmsBlock)));
        assertEq(logs[0].topics[2], bytes32(uint256(uint160(solver))));
        assertEq(logs[0].data, abi.encode(bits, energy));
    }

    function test_onlyPastBlocks() public {
        uint256[4] memory bits;
        board.submit(999, bits, 0);
        vm.expectRevert(BestKnownBoard.BlockNotInPast.selector);
        board.submit(1000, bits, 0);
        vm.expectRevert(BestKnownBoard.BlockNotInPast.selector);
        board.submit(1001, bits, 0);
        vm.expectRevert(BestKnownBoard.BlockNotInPast.selector);
        board.submit(type(uint64).max, bits, 0);
    }
}
