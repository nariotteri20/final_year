// Values are exposed to the browser through `env` in next.config.ts.
export const REPUTATION_LEDGER_ADDRESS = process.env.NEXT_PUBLIC_REPUTATION_LEDGER_ADDRESS ?? ''

// Read functions and events of contracts/src/ReputationLedger.sol
export const REPUTATION_LEDGER_ABI = [
  'function getReputation(bytes32 agentId) view returns (tuple(uint256 totalDecisions, uint256 correctDecisions, uint256 accuracyBps, uint8 tier, uint256 lastUpdated))',
  'function getFeeCoefficient(bytes32 agentId) view returns (uint256)',
  'function getDecision(bytes32 decisionHash) view returns (tuple(bytes32 agentId, bytes32 decisionHash, uint8 confidence, int8 predictedDirection, uint256 timestamp, bool outcomeRecorded, bool wasCorrect, int256 pnlDeltaBps))',
  'function getAgentHistory(bytes32 agentId) view returns (bytes32[])',
  'event DecisionRecorded(bytes32 indexed agentId, bytes32 indexed decisionHash, uint8 confidence)',
  'event OutcomeRecorded(bytes32 indexed decisionHash, bool wasCorrect, int256 pnlDeltaBps)',
  'event ReputationUpdated(bytes32 indexed agentId, uint256 accuracyBps, uint8 tier)',
]
