'use strict';
const { generateDidKeyPair, CryptoSuite } = require('@trustvc/w3c-issuer');

generateDidKeyPair(CryptoSuite.EcdsaSd2023)
  .then((result) => {
    process.stdout.write(JSON.stringify(result.didKeyPairs));
    process.exit(0);
  })
  .catch((err) => {
    process.stderr.write(String(err));
    process.exit(1);
  });
