// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title BestKnownBoard
/// @notice Public log of solutions to the QUBOs of QMS blocks.
/// @dev Claims are NOT checked here, and nothing is stored. Readers must recompute the energy from
///      the block's matrix and ignore every claim that does not match exactly.
contract BestKnownBoard {
    /// @param bits x_i is bit (i % 256) of bits[i / 256]
    event Submitted(uint64 indexed qmsBlock, address indexed solver, uint256[4] bits, int256 claimedEnergy);

    error BlockNotInPast();

    function submit(uint64 qmsBlock, uint256[4] calldata bits, int256 claimedEnergy) external {
        if (qmsBlock >= block.number) revert BlockNotInPast();
        emit Submitted(qmsBlock, msg.sender, bits, claimedEnergy);
    }
}
