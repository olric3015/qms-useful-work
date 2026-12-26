// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title UsefulWorkBoardV2
/// @notice Clients post QUBO minimisation problems with a locked reward. Solvers commit to a hashed
///         solution with a bond and reveal it later, so a pending solution cannot be copied. The
///         lowest energy wins the reward plus the bonds of everyone who did not reveal.
/// @dev Phases of a job, by block timestamp t:
///        commit:   t < commitDeadline
///        reveal:   commitDeadline <= t < revealDeadline
///        finalize: revealDeadline <= t
///      There is no owner and no admin function. Value only leaves through withdraw().
contract UsefulWorkBoardV2 {
    struct Job {
        address client;
        uint64 commitDeadline;
        uint8 n;
        uint8 kind;
        bool finalized;
        uint64 revealDeadline;
        uint64 commits;
        uint64 reveals;
        address bestSolver; // zero until the first reveal
        uint64 bestOrder; // commit order of bestSolver
        uint256 reward;
        uint256 bond;
        int256 bestEnergy;
        uint256 bestBits;
        address[] chunks; // data contracts holding the matrix, see _store
    }

    struct Commitment {
        bytes32 hash;
        uint64 order; // 1 for the first commit of a job, zero if there is none
        bool revealed;
    }

    struct JobView {
        address client;
        uint8 n;
        uint8 kind;
        bool finalized;
        uint64 commitDeadline;
        uint64 revealDeadline;
        uint64 commits;
        uint64 reveals;
        uint256 reward;
        uint256 bond;
        bytes packedQ;
    }

    /// @notice Largest n whose postJob, with no zero byte in packedQ and a full-size meta, uses at
    ///         most 80% of the 16,777,216 gas transaction cap. Measured by scripts/v2/max-n.ts.
    uint8 public constant MAX_N = 172;
    uint8 public constant MAX_KIND = 2; // 0 TSP, 1 Max-Cut, 2 portfolio
    uint256 public constant MAX_META = 4096;
    uint256 private constant CHUNK = 24_575; // 24,576-byte code limit minus the leading STOP

    uint256 public jobCount;
    mapping(uint256 jobId => Job) private _jobs;
    mapping(uint256 jobId => mapping(address solver => Commitment)) private _commitments;
    mapping(address account => uint256) private _credits;
    bool private transient _locked;

    event JobPosted(
        uint256 indexed jobId,
        address indexed client,
        uint8 n,
        uint8 indexed kind,
        uint256 reward,
        uint256 bond,
        uint64 commitDeadline,
        uint64 revealDeadline,
        bytes meta
    );
    event Committed(uint256 indexed jobId, address indexed solver, uint64 order, bytes32 h);
    event Revealed(
        uint256 indexed jobId, address indexed solver, uint64 order, uint256 bits, int256 energy, bool isBest
    );
    /// @param recipient the best solver, or the client if nobody revealed
    event Finalized(uint256 indexed jobId, address indexed recipient, uint256 reward, uint256 forfeitedBonds);
    event Withdrawn(address indexed account, uint256 amount);

    error InvalidN();
    error InvalidMatrixLength();
    error InvalidKind();
    error InvalidDeadlines();
    error MetaTooLong();
    error NoReward();
    error MatrixStoreFailed();
    error UnknownJob();
    error CommitPhaseOver();
    error NotRevealPhase();
    error RevealPhaseNotOver();
    error WrongBond();
    error AlreadyCommitted();
    error NoCommitment();
    error AlreadyRevealed();
    error HashMismatch();
    error InvalidBits();
    error AlreadyFinalized();
    error NothingToWithdraw();
    error PaymentFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (_locked) revert Reentrancy();
        _locked = true;
        _;
        _locked = false;
    }

    /// @param packedQ upper-triangular matrix, row-major, each coefficient a big-endian int32
    /// @param bond exact value every commit must send. Zero is allowed.
    /// @param meta free-form description such as city coordinates. Only emitted, never stored.
    function postJob(
        bytes calldata packedQ,
        uint8 n,
        uint64 commitDeadline,
        uint64 revealDeadline,
        uint256 bond,
        uint8 kind,
        bytes calldata meta
    ) external payable nonReentrant returns (uint256 jobId) {
        if (n < 2 || n > MAX_N) revert InvalidN();
        if (packedQ.length != _matrixBytes(n)) revert InvalidMatrixLength();
        if (kind > MAX_KIND) revert InvalidKind();
        if (commitDeadline <= block.timestamp || revealDeadline <= commitDeadline) revert InvalidDeadlines();
        if (meta.length > MAX_META) revert MetaTooLong();
        if (msg.value == 0) revert NoReward();

        jobId = jobCount++;
        Job storage job = _jobs[jobId];
        job.client = msg.sender;
        job.commitDeadline = commitDeadline;
        job.n = n;
        job.kind = kind;
        job.revealDeadline = revealDeadline;
        job.reward = msg.value;
        job.bond = bond;
        _store(job.chunks, packedQ);

        emit JobPosted(jobId, msg.sender, n, kind, msg.value, bond, commitDeadline, revealDeadline, meta);
    }

    /// @param h keccak256(abi.encode(jobId, bits, salt, msg.sender)). Use a random salt: without
    ///          one the bits can be guessed from the hash.
    function commit(uint256 jobId, bytes32 h) external payable nonReentrant {
        Job storage job = _job(jobId);
        if (block.timestamp >= job.commitDeadline) revert CommitPhaseOver();
        if (msg.value != job.bond) revert WrongBond();
        Commitment storage c = _commitments[jobId][msg.sender];
        if (c.order != 0) revert AlreadyCommitted();

        uint64 order = ++job.commits;
        c.hash = h;
        c.order = order;

        emit Committed(jobId, msg.sender, order, h);
    }

    /// @notice Scores the caller's committed solution and credits the bond back.
    function reveal(uint256 jobId, uint256 bits, bytes32 salt) external nonReentrant {
        Job storage job = _job(jobId);
        if (block.timestamp < job.commitDeadline || block.timestamp >= job.revealDeadline) revert NotRevealPhase();
        Commitment storage c = _commitments[jobId][msg.sender];
        uint64 order = c.order;
        if (order == 0) revert NoCommitment();
        if (c.revealed) revert AlreadyRevealed();
        if (keccak256(abi.encode(jobId, bits, salt, msg.sender)) != c.hash) revert HashMismatch();

        c.revealed = true;
        ++job.reveals;
        _credits[msg.sender] += job.bond;

        int256 energy = _energy(job, bits);
        int256 bestEnergy = job.bestEnergy;
        bool isBest = job.bestSolver == address(0) || energy < bestEnergy
            || (energy == bestEnergy && order < job.bestOrder);
        if (isBest) {
            job.bestSolver = msg.sender;
            job.bestOrder = order;
            job.bestEnergy = energy;
            job.bestBits = bits;
        }

        emit Revealed(jobId, msg.sender, order, bits, energy, isBest);
    }

    /// @notice Credits the reward and all unrevealed bonds. Anyone can call it.
    function finalize(uint256 jobId) external nonReentrant {
        Job storage job = _job(jobId);
        if (block.timestamp < job.revealDeadline) revert RevealPhaseNotOver();
        if (job.finalized) revert AlreadyFinalized();

        job.finalized = true;
        address recipient = job.bestSolver == address(0) ? job.client : job.bestSolver;
        uint256 reward = job.reward;
        uint256 forfeited = job.bond * (job.commits - job.reveals);
        _credits[recipient] += reward + forfeited;

        emit Finalized(jobId, recipient, reward, forfeited);
    }

    /// @notice Sends the caller's whole credit to the caller.
    function withdraw() external nonReentrant {
        uint256 amount = _credits[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        _credits[msg.sender] = 0;
        emit Withdrawn(msg.sender, amount);

        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert PaymentFailed();
    }

    function getJob(uint256 jobId) external view returns (JobView memory v) {
        Job storage job = _job(jobId);
        v.client = job.client;
        v.n = job.n;
        v.kind = job.kind;
        v.finalized = job.finalized;
        v.commitDeadline = job.commitDeadline;
        v.revealDeadline = job.revealDeadline;
        v.commits = job.commits;
        v.reveals = job.reveals;
        v.reward = job.reward;
        v.bond = job.bond;
        v.packedQ = _load(job);
    }

    function energyOf(uint256 jobId, uint256 bits) external view returns (int256) {
        return _energy(_job(jobId), bits);
    }

    /// @return solver zero address if nobody has revealed yet
    function bestOf(uint256 jobId) external view returns (address solver, int256 energy, uint256 bits) {
        Job storage job = _job(jobId);
        return (job.bestSolver, job.bestEnergy, job.bestBits);
    }

    function creditOf(address account) external view returns (uint256) {
        return _credits[account];
    }

    function _job(uint256 jobId) private view returns (Job storage job) {
        job = _jobs[jobId];
        if (job.client == address(0)) revert UnknownJob();
    }

    /// @dev 4 bytes for each of the n*(n+1)/2 coefficients
    function _matrixBytes(uint256 n) private pure returns (uint256) {
        return 2 * n * (n + 1);
    }

    /// @dev E = sum over i<=j of q[i][j] * x_i * x_j. Loads only the rows of set bits and reads
    ///      only the coefficients of pairs of set bits.
    function _energy(Job storage job, uint256 bits) private view returns (int256 energy) {
        uint256 n = job.n;
        if (bits >> n != 0) revert InvalidBits();
        address[] memory chunks = job.chunks;

        // offsets[k] = 4 * (position of the k-th set bit)
        uint256[] memory offsets = new uint256[](n);
        uint256 count;
        // Safe: count <= n <= 255, and at most 255*256/2 int32 values are summed in int256.
        unchecked {
            for (uint256 i; i < n; ++i) {
                if ((bits >> i) & 1 != 0) offsets[count++] = 4 * i;
            }

            // One spare word, because reading the last 4-byte value loads 32 bytes.
            bytes memory row = new bytes(4 * n + 32);
            for (uint256 k; k < count; ++k) {
                uint256 i = offsets[k] / 4;
                _copy(chunks, 4 * i * n - 2 * i * (i - 1), 4 * (n - i), row);
                assembly ("memory-safe") {
                    let end := add(add(offsets, 32), mul(count, 32))
                    let p := add(add(offsets, 32), mul(k, 32))
                    // q[i][j] is at row data + 4*(j - i), and offsets hold 4*j.
                    let base := sub(add(row, 32), mload(p))
                    for {} lt(p, end) { p := add(p, 32) } {
                        energy := add(energy, sar(224, mload(add(base, mload(p)))))
                    }
                }
            }
        }
    }

    /// @dev Copies matrix bytes [offset, offset + length) to the start of `to`. length is at most
    ///      one row (1020 bytes), so the range touches one chunk, or two if it crosses a border.
    function _copy(address[] memory chunks, uint256 offset, uint256 length, bytes memory to) private view {
        uint256 c = offset / CHUNK;
        uint256 start = offset % CHUNK;
        uint256 first = start + length > CHUNK ? CHUNK - start : length;
        address chunk = chunks[c];
        assembly ("memory-safe") {
            extcodecopy(chunk, add(to, 32), add(start, 1), first) // +1 skips the STOP
        }
        if (first < length) {
            chunk = chunks[c + 1];
            assembly ("memory-safe") {
                extcodecopy(chunk, add(add(to, 32), first), 1, sub(length, first))
            }
        }
    }

    /// @dev Stores the matrix as the bytecode of new contracts, each prefixed with STOP so it
    ///      cannot run. This costs about 200 gas per byte, against 690 for contract storage.
    function _store(address[] storage chunks, bytes calldata data) private {
        for (uint256 offset; offset < data.length; offset += CHUNK) {
            uint256 size = data.length - offset;
            if (size > CHUNK) size = CHUNK;
            address chunk;
            assembly ("memory-safe") {
                // Free memory is used as scratch space, so every chunk reuses the same region.
                let ptr := mload(0x40)
                // 11 bytes of init code that return everything after them, then the STOP.
                mstore(ptr, shl(160, 0x600B5981380380925939F300))
                calldatacopy(add(ptr, 12), add(data.offset, offset), size)
                chunk := create(0, ptr, add(size, 12))
            }
            if (chunk == address(0)) revert MatrixStoreFailed();
            chunks.push(chunk);
        }
    }

    function _load(Job storage job) private view returns (bytes memory data) {
        address[] memory chunks = job.chunks;
        data = new bytes(_matrixBytes(job.n));
        for (uint256 c; c < chunks.length; ++c) {
            address chunk = chunks[c];
            uint256 offset = c * CHUNK;
            uint256 size = data.length - offset;
            if (size > CHUNK) size = CHUNK;
            assembly ("memory-safe") {
                extcodecopy(chunk, add(add(data, 32), offset), 1, size)
            }
        }
    }
}
