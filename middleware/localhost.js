const net = require('node:net');

function isLoopback(address) {
    return address === '::1' || (net.isIPv4(address) && address.startsWith('127.'));
}

function listenerConfig(env) {
    const host = env.LABTECH_HOST ?? '127.0.0.1';
    if (!isLoopback(host)) {
        throw new Error('LABTECH_HOST must be a canonical 127.x.x.x address or ::1. LAN access is disabled.');
    }
    const port = env.PORT ?? '3000';
    if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) {
        throw new Error('PORT must be a decimal TCP port from 1 to 65535.');
    }
    return { host, port: Number(port) };
}

function localRequests(req, res, next) {
    const { localAddress, localPort, remoteAddress } = req.socket;
    if (!isLoopback(localAddress) || !isLoopback(remoteAddress)) {
        return res.status(403).json({ error: 'Local connections only.' });
    }
    const host = req.headers.host?.toLowerCase();
    const literal = localAddress === '::1' ? '[::1]' : localAddress;
    const suffix = ':' + localPort;
    const allowed = [literal + suffix, 'localhost' + suffix];
    if (localPort === 80) allowed.push(literal, 'localhost');
    if (req.headersDistinct.host?.length !== 1 || !allowed.includes(host)) {
        return res.status(403).json({ error: 'Unexpected local Host header.' });
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        const origin = req.headers.origin;
        const expected = 'http://' + host.replace(/:80$/, '');
        const site = req.headers['sec-fetch-site'];
        if ((origin !== undefined && origin !== expected) ||
            (site && site !== 'same-origin') ||
            (origin === undefined && !req.is('application/json'))) {
            return res.status(403).json({ error: 'Writes require a same-origin browser request or a local JSON client.' });
        }
    }
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
}

module.exports = { listenerConfig, localRequests };
