// SPDX-License-Identifier: MIT
// This line is required by Solidity. It declares the open-source license.
// MIT means anyone can use this code freely.

pragma solidity ^0.8.20;
// This tells the compiler which version of Solidity to use.
// The ^ means "version 0.8.20 or anything newer but still in the 0.8.x range".
// Version 0.8.x is important because it has built-in overflow protection —
// meaning if a number gets too big or too small, it automatically reverts
// instead of silently wrapping around to a wrong value.

// =============================================================================
// CONTRACT: EnglishAuction
// =============================================================================
// An English Auction is the classic "going once, going twice, sold!" format.
// - Starts at a minimum (reserve) price
// - Bidders compete by placing increasingly higher bids
// - When the timer runs out, the highest bidder wins
// - Losing bidders can withdraw their ETH back at any time
// =============================================================================

contract EnglishAuction {

    // =========================================================================
    // STATE VARIABLES
    // These are stored permanently on the blockchain.
    // Think of them like the contract's memory — they persist between calls.
    // =========================================================================

    address public seller;
    // 'address' is a data type that holds an Ethereum wallet address (20 bytes).
    // 'public' means anyone can read this value — Remix will auto-generate
    // a button for it so you can check who the seller is.
    // 'seller' is the person who deployed this contract (set in constructor).

    uint256 public reservePrice;
    // 'uint256' means "unsigned integer, 256 bits" — basically a very large
    // positive number. This is the most common type in Solidity.
    // This is the minimum bid the seller will accept. Bids below this revert.
    // The value is stored in WEI (the smallest unit of ETH).
    // 1 ETH = 1,000,000,000,000,000,000 wei (10^18).

    uint256 public endTime;
    // The Unix timestamp (seconds since Jan 1, 1970) when bidding closes.
    // We calculate this in the constructor: endTime = block.timestamp + duration.
    // block.timestamp gives us the current time in seconds.

    address public highestBidder;
    // Tracks who currently holds the winning bid.
    // Starts as the zero address (0x000...000) — meaning nobody yet.

    uint256 public highestBid;
    // Tracks the current winning bid amount in wei.
    // Starts at 0.

    bool public ended;
    // A simple true/false flag.
    // Starts as false. Gets set to true when endAuction() is called.
    // This prevents endAuction() from being called twice (double settlement).

    mapping(address => uint256) public pendingReturns;
    // A 'mapping' is like a dictionary or hashmap.
    // mapping(address => uint256) means: "for each address, store a uint256 number".
    // Here, pendingReturns[someAddress] = the amount of ETH that address
    // is owed back (because they were outbid).
    // We don't send ETH back automatically — we store it here and let
    // the user come claim it. This is called the "pull payment pattern"
    // and it protects against reentrancy attacks.

    // =========================================================================
    // EVENTS
    // Events are like notifications. When emitted, they get logged on the
    // blockchain and frontends (or Remix's terminal) can listen for them.
    // They're cheap to emit and very useful for debugging.
    // =========================================================================

    event AuctionStarted(address indexed seller, uint256 reservePrice, uint256 endTime);
    // 'indexed' means this field can be searched/filtered efficiently.
    // Emitted when the contract is deployed.

    event BidPlaced(address indexed bidder, uint256 amount);
    // Emitted every time someone places a successful bid.

    event AuctionEnded(address indexed winner, uint256 amount);
    // Emitted when the auction is finalized.

    event Withdrawal(address indexed bidder, uint256 amount);
    // Emitted when a losing bidder withdraws their ETH.

    // =========================================================================
    // MODIFIERS
    // Modifiers are reusable conditions. Instead of writing require() checks
    // in every function, we define them once and attach them to functions.
    // The underscore '_' means "run the rest of the function here".
    // =========================================================================

    modifier onlySeller() {
        // msg.sender is a special variable — it's the address of whoever
        // is currently calling this function.
        require(msg.sender == seller, "Only the seller can call this");
        _;
    }

    modifier onlyBeforeEnd() {
        // block.timestamp is the current block's timestamp in seconds.
        require(block.timestamp < endTime, "Auction has already ended");
        _;
    }

    modifier onlyAfterEnd() {
        require(block.timestamp >= endTime, "Auction is still running");
        _;
    }

    modifier notEnded() {
        require(!ended, "Auction was already finalized");
        _;
    }

    // =========================================================================
    // CONSTRUCTOR
    // Runs exactly once — when the contract is deployed.
    // You pass in the parameters here in Remix's Deploy panel.
    // =========================================================================

    constructor(uint256 _reservePrice, uint256 _durationSeconds) {
        // Parameters starting with _ is just a naming convention to distinguish
        // them from state variables with the same name.

        require(_reservePrice > 0, "Reserve price must be greater than zero");
        require(_durationSeconds > 0, "Duration must be greater than zero");

        seller = msg.sender;
        // msg.sender here is whoever deployed the contract — they become the seller.

        reservePrice = _reservePrice;
        // Store the minimum acceptable bid.

        endTime = block.timestamp + _durationSeconds;
        // Set the auction end time. For testing in Remix, try 300 (5 minutes)
        // or 3600 (1 hour).

        emit AuctionStarted(seller, reservePrice, endTime);
        // Notify listeners that the auction has started.
    }

    // =========================================================================
    // FUNCTIONS
    // =========================================================================

    // -------------------------------------------------------------------------
    // bid()
    // Called by anyone who wants to place a bid.
    // 'external' means it can only be called from outside the contract (saves gas).
    // 'payable' means the function can receive ETH — without this keyword,
    // sending ETH to a function would revert.
    // -------------------------------------------------------------------------
    function bid() external payable onlyBeforeEnd {

        require(msg.sender != seller, "Seller cannot bid");

        require(msg.value >= reservePrice, "Bid is below the reserve price");
        // msg.value is the amount of ETH (in wei) sent with this transaction.
        // If someone bids less than the reserve price, we reject it immediately.

        require(msg.value > highestBid, "Bid must be higher than current highest bid");
        // Can't bid the same amount or less than the current leader.

        if (highestBidder != address(0)) {
            // address(0) is the "zero address" — 0x000...000.
            // If highestBidder is still the zero address, nobody has bid yet,
            // so there's nobody to refund.
            // Otherwise, credit the previous highest bidder so they can withdraw.
            pendingReturns[highestBidder] += highestBid;
            // += adds to whatever is already stored there.
            // We don't send the ETH now — we just record they're owed it.
            // This is the pull payment pattern. Sending immediately would be
            // vulnerable to reentrancy attacks.
        }

        highestBidder = msg.sender;
        // The person who just called this function is now the leader.

        highestBid = msg.value;
        // Their bid amount becomes the new highest bid.

        // Anti-sniping mechanism:
        // If someone bids in the last 10 minutes, extend the auction by 10 minutes.
        // This prevents the unfair tactic of waiting until the last second to bid
        // so others have no time to respond.
        if (endTime - block.timestamp < 10 minutes) {
            endTime = block.timestamp + 10 minutes;
            // '10 minutes' is Solidity shorthand — it equals 600 (seconds).
            // Other time units: 1 seconds, 1 minutes, 1 hours, 1 days, 1 weeks.
        }

        emit BidPlaced(msg.sender, msg.value);
        // Log this bid so it appears in Remix's terminal output.
    }

    // -------------------------------------------------------------------------
    // withdraw()
    // Losing bidders call this to get their ETH back.
    // Can be called at any time — before or after the auction ends.
    // -------------------------------------------------------------------------
    function withdraw() external returns (bool) {
        // 'returns (bool)' means this function returns true or false.

        uint256 amount = pendingReturns[msg.sender];
        // Read how much ETH the caller is owed.

        require(amount > 0, "Nothing to withdraw");
        // If they're not owed anything, reject the call.

        pendingReturns[msg.sender] = 0;
        // CRITICAL: Zero out the balance BEFORE sending ETH.
        // If we sent first and then zeroed, a malicious contract could
        // call withdraw() again inside the same transaction (reentrancy attack)
        // and drain more ETH than they're owed.
        // This ordering (zero → send) is the core of reentrancy protection.

        (bool success, ) = payable(msg.sender).call{value: amount}("");
        // This is how you send ETH in modern Solidity.
        // payable(msg.sender) converts the address to a payable address.
        // .call{value: amount}("") sends the ETH and returns (success, returndata).
        // We only care about success, so we ignore the second return value with _.

        require(success, "ETH transfer failed");
        // If the transfer failed for any reason, revert everything.

        emit Withdrawal(msg.sender, amount);

        return true;
    }

    // -------------------------------------------------------------------------
    // endAuction()
    // Finalizes the auction. Can only be called by the seller, after end time,
    // and only once (notEnded modifier).
    // -------------------------------------------------------------------------
    function endAuction() external onlySeller onlyAfterEnd notEnded {

        ended = true;
        // Set this flag FIRST — before any ETH transfers.
        // Same principle as the withdraw() function: update state before
        // interacting with external addresses.

        if (highestBidder == address(0)) {
            // Nobody bid — auction ends with no winner.
            // Nothing to transfer. Just mark it as ended.
            emit AuctionEnded(address(0), 0);
            return;
            // 'return' exits the function early here.
        }

        // There was a winner — transfer the ETH to the seller.
        (bool success, ) = payable(seller).call{value: highestBid}("");
        require(success, "Transfer to seller failed");

        emit AuctionEnded(highestBidder, highestBid);

        // NOTE: In a full implementation, you would also transfer the NFT or
        // asset to highestBidder here. For now in Remix we're just handling ETH.
    }

    // -------------------------------------------------------------------------
    // getTimeLeft()
    // A helper view function — costs no gas when called off-chain.
    // Returns how many seconds are left in the auction.
    // -------------------------------------------------------------------------
    function getTimeLeft() external view returns (uint256) {
        if (block.timestamp >= endTime) {
            return 0;
            // Auction already over — return 0.
        }
        return endTime - block.timestamp;
    }

    // -------------------------------------------------------------------------
    // getContractBalance()
    // Returns how much ETH the contract is currently holding.
    // Useful for debugging in Remix — you can verify ETH is locked correctly.
    // -------------------------------------------------------------------------
    function getContractBalance() external view returns (uint256) {
        return address(this).balance;
        // address(this) refers to this contract itself.
        // .balance gives its current ETH balance in wei.
    }

    // -------------------------------------------------------------------------
    // receive()
    // A special fallback function. If someone sends ETH to the contract address
    // directly (not through bid()), this function handles it.
    // For our auction, we just revert — all ETH must come through bid().
    // -------------------------------------------------------------------------
    receive() external payable {
        revert("Please use the bid() function to participate");
    }
}