/* Public rooms use PeerServer for discovery and a WebRTC data channel for play. */
'use strict';
(function () {
  const peerScript = new URL('vendor/peerjs.min.js', document.currentScript.src);
  const peerId = code => 'undead-protocol-v1-' + code;
  const label = 'undead-protocol-coop-v1';
  const serialization = 'raw';
  const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  const handshakeMs = 14000;
  let loading;

  function loadPeer() {
    if (window.Peer) return Promise.resolve();
    if (!loading) loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = peerScript.href;
      script.onload = () => window.Peer ? resolve() : reject(new Error('Online co-op could not load.'));
      script.onerror = () => { script.remove(); reject(new Error('Online co-op could not load.')); };
      document.head.appendChild(script);
    }).catch(error => { loading = null; throw error; });
    return loading;
  }

  function roomCode() {
    const bytes = crypto.getRandomValues(new Uint8Array(5));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  function waitForPeer(peer, signal) {
    return new Promise((resolve, reject) => {
      function finish(error) {
        peer.off('open', connected);
        peer.off('error', failed);
        signal.removeEventListener('abort', aborted);
        if (error) { peer.destroy(); reject(error); }
        else resolve();
      }
      function connected() { finish(); }
      function failed(error) { finish(error); }
      function aborted() { finish(signal.reason); }
      peer.on('open', connected);
      peer.on('error', failed);
      if (signal.aborted) aborted();
      else signal.addEventListener('abort', aborted, { once: true });
    });
  }

  async function open(role, enteredCode, signal) {
    await loadPeer();
    signal.throwIfAborted();
    const host = role === 'host';
    let code = enteredCode, peer;
    // Only the host registers the room ID with the public signaling service.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (host) code = roomCode();
      peer = new window.Peer(host ? peerId(code) : undefined, { secure: true, config: { iceServers } });
      try {
        await waitForPeer(peer, AbortSignal.any([signal, AbortSignal.timeout(8000)]));
        break;
      } catch (error) {
        if (signal.aborted) throw error;
        if (!host || error.type !== 'unavailable-id' || attempt === 2) {
          throw new Error('Could not reach online matchmaking. Try again.');
        }
      }
    }

    let connection = null, timer = null, closed = false, ready = false;
    function close() {
      closed = true;
      clearTimeout(timer);
      peer.destroy();
    }

    function start(handlers) {
      function setReady() {
        if (ready) return;
        ready = true;
        clearTimeout(timer);
        handlers.presence(true);
      }

      function failed(conn, message) {
        if (closed || conn !== connection) return;
        clearTimeout(timer);
        connection = null;
        const wasReady = ready;
        ready = false;
        conn.close();
        if (host) {
          if (wasReady) handlers.presence(false);
        } else handlers.closed(message);
      }

      function attach(conn) {
        if (!conn || connection || closed || conn.label !== label || conn.serialization !== serialization) {
          conn?.close();
          return;
        }
        connection = conn;
        timer = setTimeout(() => failed(conn, 'Could not connect to your friend. Check the room code or try another network.'), handshakeMs);
        conn.on('open', () => {
          if (closed || conn !== connection || !host) return;
          conn.send('ready');
          setReady();
        });
        conn.on('data', message => {
          if (closed || conn !== connection || typeof message !== 'string') return;
          if (!ready && !host && message === 'ready') { setReady(); return; }
          if (!ready || message.length > 24000) return;
          let frame;
          try { frame = JSON.parse(message); } catch { return; }
          if (frame && typeof frame === 'object' && !Array.isArray(frame)) handlers.frame(frame);
        });
        conn.on('close', () => failed(conn, 'The host left the room.'));
        conn.on('error', () => failed(conn, 'Lost the connection to your friend.'));
      }

      peer.on('disconnected', () => {
        if (!closed && !ready) handlers.closed('Lost the connection to online matchmaking. Try again.');
      });
      peer.on('error', error => {
        if (closed || ready) return;
        if (!host && error.type === 'peer-unavailable') handlers.closed('Room not found. Check the code with your host.');
        else if (!host || peer.destroyed) handlers.closed('Could not connect to online matchmaking. Try again.');
      });
      if (host) peer.on('connection', attach);
      else attach(peer.connect(peerId(code), { label, serialization, reliable: true }));
    }

    return {
      code, start, close,
      canSend() { return ready && connection?.open && (connection.dataChannel?.bufferedAmount ?? 0) < 16000; },
      send(frame) { connection.send(JSON.stringify(frame)); },
    };
  }

  UP.CoopOnline = { open };
})();
