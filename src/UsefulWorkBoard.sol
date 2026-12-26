// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title UsefulWorkBoard
/// @notice Clients post QUBO minimisation problems with a locked reward. Solvers submit bit
///         vectors, the contract scores them on chain, and the lowest energy is paid after the
///         deadline. There is no owner and no admin function.
/// @dev Submissions are public, so a pending solution can be copied and front-run. A production
///      version would need commit-reveal. This contract is for testnet use.
contract UsefulWorkBoard {
    struct Job {
        address client;
        uint64 deadline;
        uint8 n;
        bool settled;
        address matrix; // data contract holding q, see _store
        uint256 reward;
        address bestSolver; // zero until the first submission
        int256 bestEnergy;
        uint256 bestBits;
    }

    uint8 public constant MAX_N = 36;

    uint256 public jobCount;
    mapping(uint256 jobId => Job) private _jobs;
    bool private _locked;

    event JobPosted(uint256 indexed jobId, address indexed client, uint8 n, uint64 deadline, uint256 reward);
    event Submitted(uint256 indexed jobId, address indexed solver, uint256 bits, int256 energy, bool isBest);
    /// @param refunded true if nobody submitted and the reward went back to the client
    event Settled(uint256 indexed jobId, address indexed recipient, uint256 amount, bool refunded);

    error InvalidSize();
    error InvalidDeadline();
    error NoReward();
    error CoefficientOutOfRange(uint256 index);
    error MatrixStoreFailed();
    error UnknownJob();
    error InvalidBits();
    error DeadlinePassed();
    error DeadlineNotReached();
    error AlreadySettled();
    error PaymentFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (_locked) revert Reentrancy();
        _locked = true;
        _;
        _locked = false;
    }

    /// @param q upper-triangular matrix, row-major, length n*(n+1)/2. Each value must fit int128,
    ///          which guarantees that no energy can overflow int256.
    /// @param deadline last timestamp at which submissions are accepted
    function postJob(int256[] calldata q, uint8 n, uint64 deadline) external payable returns (uint256 jobId) {
        if (n == 0 || n > MAX_N || q.length != (uint256(n) * (uint256(n) + 1)) / 2) revert InvalidSize();
        if (deadline <= block.timestamp) revert InvalidDeadline();
        if (msg.value == 0) revert NoReward();

        jobId = jobCount++;
        Job storage job = _jobs[jobId];
        job.client = msg.sender;
        job.deadline = deadline;
        job.n = n;
        job.matrix = _store(q);
        job.reward = msg.value;

        emit JobPosted(jobId, msg.sender, n, deadline, msg.value);
    }

    /// @param bits solution, bit i = x_i. Bits at positions >= n must be zero.
    function submit(uint256 jobId, uint256 bits) external {
        Job storage job = _job(jobId);
        if (block.timestamp > job.deadline) revert DeadlinePassed();

        int256 energy = _energy(job, bits);
        // Strict comparison: on a tie the earlier submission stays.
        bool isBest = job.bestSolver == address(0) || energy < job.bestEnergy;
        if (isBest) {
            job.bestSolver = msg.sender;
            job.bestEnergy = energy;
            job.bestBits = bits;
        }

        emit Submitted(jobId, msg.sender, bits, energy, isBest);
    }

    /// @notice Pays the best solver, or refunds the client if nobody submitted. Anyone can call it.
    /// @dev Reverts if the recipient rejects the payment. The job then stays unsettled.
    function settle(uint256 jobId) external nonReentrant {
        Job storage job = _job(jobId);
        if (block.timestamp <= job.deadline) revert DeadlineNotReached();
        if (job.settled) revert AlreadySettled();

        job.settled = true;
        uint256 amount = job.reward;
        bool refunded = job.bestSolver == address(0);
        address recipient = refunded ? job.client : job.bestSolver;
        emit Settled(jobId, recipient, amount, refunded);

        (bool ok,) = recipient.call{value: amount}("");
        if (!ok) revert PaymentFailed();
    }

    function getJob(uint256 jobId)
        external
        view
        returns (address client, uint8 n, uint64 deadline, uint256 reward, bool settled, int256[] memory q)
    {
        Job storage job = _job(jobId);
        return (job.client, job.n, job.deadline, job.reward, job.settled, _load(job.matrix, job.n));
    }

    function energyOf(uint256 jobId, uint256 bits) external view returns (int256) {
        return _energy(_job(jobId), bits);
    }

    /// @return solver zero address if there is no submission yet
    function bestOf(uint256 jobId) external view returns (address solver, int256 energy, uint256 bits) {
        Job storage job = _job(jobId);
        return (job.bestSolver, job.bestEnergy, job.bestBits);
    }

    function _job(uint256 jobId) private view returns (Job storage job) {
        job = _jobs[jobId];
        if (job.client == address(0)) revert UnknownJob();
    }

    /// @dev energy = sum over i<=j of q[i][j] * x_i * x_j. Only visits pairs of set bits.
    function _energy(Job storage job, uint256 bits) private view returns (int256 energy) {
        uint256 n = job.n;
        if (bits >> n != 0) revert InvalidBits();
        int256[] memory q = _load(job.matrix, n);

        // Safe: at most 666 terms, each within int128, and all indices are below n*(n+1)/2.
        unchecked {
            uint256 row; // index of q[i][i]
            for (uint256 i; i < n; ++i) {
                uint256 rest = bits >> i; // bit 0 is x_i, bit d is x_(i+d)
                if (rest & 1 != 0) {
                    for (uint256 k = row; rest != 0; ++k) {
                        if (rest & 1 != 0) energy += q[k];
                        rest >>= 1;
                    }
                }
                row += n - i;
            }
        }
    }

    /// @dev Stores q as the bytecode of a new contract, prefixed with STOP so it cannot run.
    ///      At n = 36 that is 666 * 32 + 1 = 21313 bytes, under the 24576-byte code limit. It costs
    ///      about 200 gas per byte, against 22100 gas per 32-byte word for contract storage.
    function _store(int256[] calldata q) private returns (address pointer) {
        for (uint256 i; i < q.length; ++i) {
            if (q[i] != int256(int128(q[i]))) revert CoefficientOutOfRange(i);
        }
        // Init code: copy everything after these 11 bytes to memory and return it.
        bytes memory initCode = abi.encodePacked(hex"600B5981380380925939F3", hex"00", q);
        assembly ("memory-safe") {
            pointer := create(0, add(initCode, 32), mload(initCode))
        }
        if (pointer == address(0)) revert MatrixStoreFailed();
    }

    function _load(address pointer, uint256 n) private view returns (int256[] memory q) {
        q = new int256[]((n * (n + 1)) / 2);
        assembly ("memory-safe") {
            extcodecopy(pointer, add(q, 32), 1, mul(mload(q), 32))
        }
    }
}
