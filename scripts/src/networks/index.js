// Every network we support. To add one later: create its file and list it here.
const cpx = require('./cpx');
const adgate = require('./adgate');

module.exports = { [cpx.slug]: cpx, [adgate.slug]: adgate };
