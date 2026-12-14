require("dotenv").config({ path: require("path").join(__dirname, "../frontend/.env"), quiet: true });
require("@nomicfoundation/hardhat-toolbox");

const key = process.env.DEPLOYER_PRIVATE_KEY;

module.exports = {
  solidity: "0.8.24",
  paths: { sources: "./src" },
  networks: {
    // Local copy of Base Sepolia, used by: npm run test:fork
    hardhat: {
      chainId: 84532,
      chains: { 84532: { hardforkHistory: { cancun: 0 } } },
      ...(process.env.FORK_URL ? { forking: { url: process.env.FORK_URL } } : {}),
    },
    baseSepolia: {
      url: process.env.RPC_URL || "https://sepolia.base.org",
      chainId: 84532, // deployment fails if the RPC is any other chain
      accounts: key ? [key] : [],
    },
  },
};
