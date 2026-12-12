const { rebrandClientAssets } = require('./rebrand-client.cjs');
const { resolve } = require('node:path');
rebrandClientAssets(resolve(__dirname, '..'));
