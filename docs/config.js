// Live config. MeQuest runs on Gno.land mainnet (gnoland-1). The original
// onyx-1 testnet deployment is still reachable with ?net=testnet.
(function () {
  var A = 'g1hwcp3aah5ehwq7zvz74c4x5nzewtgz2qmwjj0l'; // David's wallet: deployer + admin
  var NETS = {
    mainnet: {
      net: 'mainnet',
      label: 'gnoland-1 mainnet',
      short: 'gnoland-1',
      test: false,
      rpc: 'https://rpc.gno.land:443',
      chainId: 'gnoland-1',
      explorer: 'https://gno.land',
      mequest: 'gno.land/r/' + A + '/mequest',
      learn: 'gno.land/r/' + A + '/mqlearn',
      vip: 'gno.land/r/' + A + '/vipbook',
      hide: [],
      // Mainnet charges the full fee you set, so keep it close to real use:
      // gas price is 1 ugnot per 1000 gas, a claim uses about 10M gas.
      gasWanted: 30000000,
      gasFee: 60000
    },
    testnet: {
      net: 'testnet',
      label: 'onyx-1 testnet',
      short: 'onyx-1',
      test: true,
      rpc: 'https://rpc.onyx.testnets.gno.land:443',
      chainId: 'onyx-1',
      explorer: 'https://onyx.testnets.gno.land',
      mequest: 'gno.land/r/' + A + '/mequest',
      learn: 'gno.land/r/g19wtfynq85kjx3uum4emfryvn3w87m0yw3kxmy7/mqlearn2',
      vip: 'gno.land/r/g19wtfynq85kjx3uum4emfryvn3w87m0yw3kxmy7/vipbook2',
      // Old quests tied to the first mqlearn deploy, which the testnet never enabled.
      hide: [8, 15],
      gasWanted: 50000000,
      gasFee: 1000000
    }
  };
  var want = '';
  try { want = new URLSearchParams(location.search).get('net') || ''; } catch (e) {}
  var C = NETS[want === 'testnet' ? 'testnet' : 'mainnet'];
  C.seasonEnd = '2026-12-31T23:59:00Z';
  window.MQ_NETS = NETS;
  window.MQ_CONFIG = C;
})();
