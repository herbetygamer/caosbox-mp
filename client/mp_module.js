/* ===== CaosBox Multiplayer v3 (injected) =====
   Injetado DENTRO do IIFE do jogo (antes do "})();" final).
   Envolve algumas funções do jogo para adicionar rede: avatares, PvP (tiro/chute/bomba),
   vida/morte/respawn, placar, props e bombas compartilhados.
   v3: corrige PvP que nunca acertava (player.alive não existia), chute que mandava
   dano para "undefined", reconexão automática, servidor padrão embutido, UI que
   não cobre mais os botões do jogo, props enviados para quem entra depois. */
(function () {
  try {
    if (typeof WebSocket === 'undefined' || typeof THREE === 'undefined' || typeof scene === 'undefined' || typeof player === 'undefined') return;

    // ---------- config ----------
    var DEFAULT_SERVER = '__DEFAULT_SERVER__';
    if (DEFAULT_SERVER.indexOf('__') === 0) DEFAULT_SERVER = '';
    function getHash(name, fb) {
      var m = (location.hash || '').match(new RegExp('[?&#]' + name + '=([^&]+)'));
      return m ? decodeURIComponent(m[1]) : fb;
    }
    function getQuery(name, fb) {
      var m = (location.search || '').match(new RegExp('[?&]' + name + '=([^&]+)'));
      return m ? decodeURIComponent(m[1]) : fb;
    }
    function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
    function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
    function normalizeUrl(u) {
      u = String(u || '').trim();
      if (!u) return '';
      if (/^https:\/\//i.test(u)) u = 'wss://' + u.slice(8);
      else if (/^http:\/\//i.test(u)) u = 'ws://' + u.slice(7);
      else if (!/^wss?:\/\//i.test(u)) u = 'wss://' + u;
      return u.replace(/\/+$/, '');
    }
    var STORE_URL = 'caosbox_mp_url3', STORE_NAME = 'caosbox_mp_name';
    var serverUrl = normalizeUrl(getHash('mp', getQuery('mp', lsGet(STORE_URL) || DEFAULT_SERVER)));
    var playerName = getHash('name', getQuery('name', lsGet(STORE_NAME) || ('Player' + Math.floor(Math.random() * 900 + 100))));

    // ---------- state ----------
    var ws = null, connected = false, wantConnected = false, myId = null, myColor = 0x4fc3f7;
    var retryTimer = null, retryCount = 0;
    var remotes = new Map();         // id -> {id, group, tx,ty,tz,tyaw, last, deadUntil}
    var scores = new Map();          // id -> {name, kills, deaths, color}
    var mpRemoteProps = new Map();   // key(owner:netId) -> mesh (proxy)
    var mpRemoteBombs = new Map();   // key(owner:netId) -> group (proxy)
    var mpOwnedProps = new Map();    // netId -> real prop
    var mpOwnedBombs = new Map();    // netId -> real bomb
    var mpNextPropId = 1, mpNextBombId = 1, mpLastSync = 0, mpSpawningByPlayer = false;
    var palettes = [0x4fc3f7, 0xff7043, 0x9ccc65, 0xba68c8, 0xffd54f, 0x4db6ac, 0xf06292, 0x7986cb, 0xff8a65, 0x64ffda];
    function colorFor(id) { var n = 0, s = String(id); for (var i = 0; i < s.length; i++) n = (n * 31 + s.charCodeAt(i)) >>> 0; return palettes[n % palettes.length]; }
    function hex(c) { return '#' + ('000000' + (c >>> 0).toString(16)).slice(-6); }
    function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function rkey(owner, netId) { return owner + ':' + netId; }

    // ---------- player combat state ----------
    // FIX v3: o objeto "player" original não tem "alive"; sem isso nenhum tiro/dano funcionava.
    player.maxHp = 100; player.hp = 100; player.alive = true; player.mpDead = false; player.mpRespawnAt = 0;
    function addScore(id, name, color) {
      var s = scores.get(id) || { name: name || 'Player', kills: 0, deaths: 0, color: color };
      if (name) s.name = name; if (color != null) s.color = color;
      scores.set(id, s);
      return s;
    }

    // ---------- avatar builders ----------
    // ---------- avatar = MESMO corpo articulado do jogador local (mesma skin) ----------
    var GC = {};
    function G(w, h, d) { var k = w + 'x' + h + 'x' + d; return GC[k] || (GC[k] = new THREE.BoxGeometry(w, h, d)); }
    function M(geo, mat, x, y, z, parent, shadow) { var m = new THREE.Mesh(geo, mat); m.position.set(x || 0, y || 0, z || 0); if (shadow) m.castShadow = true; parent.add(m); return m; }
    var MAT_SIGHT = new THREE.MeshBasicMaterial({ color: 0x4dff88 });
    var MAT_SPAWN_W = new THREE.MeshBasicMaterial({ color: 0xffaa2b, wireframe: true });
    var MAT_SPAWN_C = new THREE.MeshBasicMaterial({ color: 0x38e4ff });
    var MAT_MUZZLE = new THREE.MeshBasicMaterial({ color: 0xffdf70, transparent: true, opacity: 0.92 });
    var MAT_BEAM = (typeof MAT.beam !== 'undefined') ? MAT.beam : new THREE.MeshBasicMaterial({ color: 0x38e4ff, transparent: true, opacity: 0.6 });
    function makeAvatar() {
      var root = new THREE.Group(); root.userData.remoteId = null;
      var body = new THREE.Group(); root.add(body);
      var pelvisPivot = new THREE.Group(); pelvisPivot.position.y = 0.88; body.add(pelvisPivot);
      M(G(0.37, 0.14, 0.22), MAT.pPants, 0, 0, 0, pelvisPivot, true);
      M(G(0.40, 0.065, 0.245), MAT.pBoot, 0, 0.055, 0, pelvisPivot);
      M(G(0.08, 0.072, 0.03), MAT.pAccent, 0, 0.055, -0.125, pelvisPivot);
      M(G(0.06, 0.11, 0.11), MAT.pPouch, -0.22, 0.02, -0.02, pelvisPivot);
      M(G(0.06, 0.11, 0.11), MAT.pPouch, 0.22, 0.02, -0.02, pelvisPivot);
      var spinePivot = new THREE.Group(); spinePivot.position.y = 0.07; pelvisPivot.add(spinePivot);
      M(G(0.38, 0.22, 0.22), MAT.pShirt, 0, 0.11, 0, spinePivot, true);
      M(G(0.44, 0.35, 0.26), MAT.pVest, 0, 0.36, 0, spinePivot, true);
      for (var i = -1; i <= 1; i++) M(G(0.095, 0.14, 0.055), MAT.pPouch, i * 0.12, 0.27, -0.145, spinePivot);
      M(G(0.14, 0.06, 0.03), MAT.pAccent, 0, 0.44, -0.135, spinePivot);
      M(G(0.30, 0.32, 0.14), MAT.pPouch, 0, 0.36, 0.18, spinePivot, true);
      M(G(0.24, 0.04, 0.02), MAT.pAccent, 0, 0.44, 0.255, spinePivot);
      var headPivot = new THREE.Group(); headPivot.position.y = 0.56; spinePivot.add(headPivot);
      M(G(0.13, 0.08, 0.13), MAT.pSkin, 0, 0.03, 0, headPivot);
      M(G(0.25, 0.27, 0.25), MAT.pSkin, 0, 0.19, 0, headPivot, true);
      M(G(0.275, 0.15, 0.275), MAT.pVest, 0, 0.26, 0.005, headPivot, true);
      M(G(0.24, 0.085, 0.04), MAT.pVisor, 0, 0.20, -0.125, headPivot);
      function arm(side) {
        var sh = new THREE.Group(); sh.position.set(side * 0.29, 0.48, 0);
        M(G(0.15, 0.12, 0.16), MAT.pVest, 0, -0.02, 0, sh);
        M(G(0.13, 0.29, 0.13), MAT.pShirt, 0, -0.15, 0, sh, true);
        var elbow = new THREE.Group(); elbow.position.y = -0.29; sh.add(elbow);
        M(G(0.115, 0.26, 0.115), MAT.pSkin, 0, -0.13, 0, elbow, true);
        M(G(0.128, 0.06, 0.128), MAT.pShirt, 0, -0.03, 0, elbow);
        M(G(0.105, 0.11, 0.11), MAT.pGlove, 0, -0.29, 0, elbow);
        var hand = new THREE.Group(); hand.position.y = -0.29; elbow.add(hand); // ponto onde a ferramenta é segurada
        spinePivot.add(sh);
        return { sh: sh, elbow: elbow, hand: hand };
      }
      var armL = arm(-1), armR = arm(1);
      function leg(side) {
        var hip = new THREE.Group(); hip.position.set(side * 0.115, -0.05, 0);
        M(G(0.155, 0.42, 0.165), MAT.pPants, 0, -0.20, 0, hip, true);
        M(G(0.03, 0.14, 0.11), MAT.pPouch, side * 0.082, -0.20, 0, hip);
        var knee = new THREE.Group(); knee.position.y = -0.40; hip.add(knee);
        M(G(0.13, 0.11, 0.045), MAT.pBoot, 0, -0.01, -0.082, knee);
        M(G(0.135, 0.39, 0.145), MAT.pPants, 0, -0.19, 0, knee, true);
        var ankle = new THREE.Group(); ankle.position.y = -0.37; knee.add(ankle);
        M(G(0.148, 0.105, 0.25), MAT.pBoot, 0, -0.03, -0.048, ankle, true);
        M(G(0.156, 0.032, 0.265), MAT.pSole, 0, -0.075, -0.048, ankle);
        M(G(0.14, 0.055, 0.06), MAT.pPouch, 0, -0.04, -0.16, ankle);
        pelvisPivot.add(hip);
        return { hip: hip, knee: knee, ankle: ankle };
      }
      var legL = leg(-1), legR = leg(1);

      // ---- ferramentas na mão direita (versão 3ª pessoa das ferramentas do jogo) ----
      // No espaço da mão: o antebraço aponta para -Y; "para frente" da mão = -Z.
      var hammer = new THREE.Group();
      M(G(0.042, 0.042, 0.62), MAT.plank, 0, 0, -0.22, hammer);
      M(G(0.052, 0.052, 0.18), MAT.pBoot, 0, 0, 0.0, hammer);
      M(G(0.13, 0.26, 0.13), MAT.steelFrame, 0, 0, -0.52, hammer, true);
      M(G(0.136, 0.266, 0.035), MAT.pAccent, 0, 0, -0.52, hammer);
      var pistol = new THREE.Group();
      M(G(0.055, 0.28, 0.068), MAT.steelFrame, 0, -0.12, -0.06, pistol, true);
      M(G(0.05, 0.24, 0.045), MAT.pBoot, 0, -0.10, -0.02, pistol);
      M(G(0.046, 0.068, 0.12), MAT.pBoot, 0, 0.0, 0.02, pistol);
      M(G(0.014, 0.014, 0.014), MAT_SIGHT, 0, -0.24, -0.1, pistol);
      M(G(0.058, 0.12, 0.016), MAT.pAccent, 0, -0.10, -0.095, pistol);
      var muzzle = M(G(0.14, 0.18, 0.14), MAT_MUZZLE, 0, -0.34, -0.06, pistol); muzzle.visible = false; muzzle.raycast = function () {};
      var bomb = new THREE.Group();
      M(G(0.14, 0.18, 0.10), MAT.bomb, 0, -0.06, -0.05, bomb, true);
      M(G(0.148, 0.05, 0.03), MAT.pAccent, 0, -0.06, -0.10, bomb);
      M(G(0.03, 0.03, 0.022), MAT.bombLedOn, 0.03, -0.08, -0.105, bomb);
      var spawner = new THREE.Group();
      M(G(0.14, 0.14, 0.14), MAT_SPAWN_W, 0, -0.06, -0.1, spawner);
      M(G(0.06, 0.06, 0.06), MAT_SPAWN_C, 0, -0.06, -0.1, spawner);
      [hammer, pistol, bomb, spawner].forEach(function (t) { t.visible = false; armR.hand.add(t); });
      var beam = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 6), MAT_BEAM);
      beam.rotation.x = Math.PI / 2; beam.visible = false; beam.raycast = function () {};
      body.add(beam);

      root.userData.rig = {
        body: body, pelvisPivot: pelvisPivot, spinePivot: spinePivot, headPivot: headPivot,
        armL: armL, armR: armR, legL: legL, legR: legR,
        tools: [null, hammer, pistol, bomb, spawner], muzzle: muzzle, beam: beam
      };
      return root;
    }

    // Animação procedural igual à do jogador local (andar, correr, agachar, deslizar, pular,
    // soco, marreta, chute, tiro, arremesso, segurar objeto).
    function animateRemote(r, dt, elapsed) {
      var rig = r.group.userData.rig; if (!rig) return;
      var a = r.anim;
      // timers locais (iniciados pelos eventos recebidos)
      a.kt = Math.max(0, a.kt - dt); a.pt = Math.max(0, a.pt - dt); a.ht = Math.max(0, a.ht - dt);
      a.ta = Math.max(0, a.ta - dt); a.mz = Math.max(0, a.mz - dt);
      var hSpeed = Math.hypot(a.vx, a.vz);
      var sliding = a.sl > 0;
      var targetBlend = (a.g && !sliding) ? Math.min(1, hSpeed / 4.2) : 0;
      a.mb += (targetBlend - a.mb) * (1 - Math.exp(-10 * dt));
      if (a.g && !sliding && hSpeed > 0.35) a.ph += hSpeed * (a.sp ? 1.48 : (a.c ? 2.05 : 1.75)) * dt;
      var ph = a.ph, mb = a.mb, isRun = !!a.sp;
      var byaw = r.group.rotation.y;
      var fwdX = -Math.sin(byaw), fwdZ = -Math.cos(byaw), rgtX = Math.cos(byaw), rgtZ = -Math.sin(byaw);
      var stride = mb * (isRun ? 0.92 : (a.c ? 0.48 : 0.62));
      var fwdDot = (a.vx * fwdX + a.vz * fwdZ) / Math.max(1, hSpeed);
      var signF = fwdDot >= -0.2 ? 1 : -1;
      var strafeVel = a.vx * rgtX + a.vz * rgtZ;
      var breath = Math.sin(elapsed * 2.2 + r.id) * 0.012;
      var crouchAmt = a.c ? 1 : 0;
      var P = rig.pelvisPivot, S = rig.spinePivot, LL = rig.legL, LR = rig.legR, AL = rig.armL, AR = rig.armR;

      P.position.y = 0.87 + (sliding ? -0.44 : -crouchAmt * 0.28) + Math.abs(Math.sin(ph)) * 0.045 * mb;
      P.rotation.y = Math.sin(ph) * 0.14 * mb;
      P.rotation.z = Math.cos(ph) * 0.045 * mb;

      if (sliding) {
        S.rotation.set(0.56, 0.22, -0.14);
        LR.hip.rotation.x = 1.38; LR.knee.rotation.x = -0.14; LR.ankle.rotation.x = 0.28;
        LL.hip.rotation.x = 0.65; LL.knee.rotation.x = -1.62; LL.ankle.rotation.x = 0.2;
      } else if (!a.g) {
        var rise = Math.max(-1, Math.min(1, a.vy / 8));
        S.rotation.set(-0.14 + rise * 0.05, 0, 0);
        LL.hip.rotation.x = 0.42 + rise * 0.22; LL.knee.rotation.x = -0.95 - rise * 0.25;
        LR.hip.rotation.x = -0.18 + rise * 0.15; LR.knee.rotation.x = -0.48;
        LL.ankle.rotation.x = -0.22; LR.ankle.rotation.x = -0.15;
      } else {
        var sL = Math.sin(ph) * signF, sR = -sL;
        var liftL = Math.max(0, Math.cos(ph) * signF), liftR = Math.max(0, -Math.cos(ph) * signF);
        var crouchHip = crouchAmt * 0.62, crouchKnee = -crouchAmt * 1.05;
        LL.hip.rotation.x = sL * stride + crouchHip;
        LR.hip.rotation.x = sR * stride + crouchHip;
        LL.knee.rotation.x = Math.min(0, -liftL * (isRun ? 1.28 : 0.78) * mb - Math.max(0, -sL) * 0.25 * mb + crouchKnee);
        LR.knee.rotation.x = Math.min(0, -liftR * (isRun ? 1.28 : 0.78) * mb - Math.max(0, -sR) * 0.25 * mb + crouchKnee);
        LL.ankle.rotation.x = Math.max(-0.45, Math.min(0.45, -LL.hip.rotation.x * 0.35 - LL.knee.rotation.x * 0.35));
        LR.ankle.rotation.x = Math.max(-0.45, Math.min(0.45, -LR.hip.rotation.x * 0.35 - LR.knee.rotation.x * 0.35));
        S.rotation.set(-(isRun ? 0.24 : 0.08) * mb - crouchAmt * 0.28 + breath, -Math.sin(ph) * 0.18 * mb, -strafeVel * 0.015);
      }

      // chute frontal (perna direita)
      if (a.kt > 0) {
        var k = 1 - a.kt / 0.48, hipA = 0, kneeA = 0, t;
        if (k < 0.28) { t = k / 0.28; hipA = t * 1.45; kneeA = -t * 1.45; }
        else if (k < 0.56) { t = (k - 0.28) / 0.28; hipA = 1.45 + Math.sin(t * Math.PI) * 0.22; kneeA = -1.45 * (1 - Math.min(1, t * 1.35)) - 0.06; }
        else { t = (k - 0.56) / 0.44; hipA = 1.45 * (1 - t); kneeA = -0.35 * (1 - t); }
        LR.hip.rotation.x = hipA; LR.knee.rotation.x = kneeA; LR.ankle.rotation.x = 0.32;
        S.rotation.x += 0.22 * Math.sin(k * Math.PI);
      }

      // braços: balanço ao andar
      var armSwing = Math.sin(ph) * (isRun ? 0.88 : 0.48) * mb;
      AL.sh.rotation.set(-armSwing, 0, 0); AR.sh.rotation.set(armSwing, 0, 0);
      AL.elbow.rotation.x = isRun ? 1.15 : 0.28 + Math.max(0, -armSwing) * 0.45;
      AR.elbow.rotation.x = isRun ? 1.15 : 0.28 + Math.max(0, armSwing) * 0.45;

      var tool = a.gr ? -1 : (a.tool | 0);
      var aim = Math.max(-1.1, Math.min(1.1, a.pitch || 0));
      // pose de cada ferramenta segurada
      if (tool === 1) { AR.sh.rotation.x = 0.55; AR.elbow.rotation.x = 0.95; AL.sh.rotation.x = 0.5; AL.sh.rotation.z = -0.35; AL.elbow.rotation.x = 1.0; }
      else if (tool === 2) { AR.sh.rotation.x = 1.5 + aim * 0.85; AR.sh.rotation.z = 0.08; AR.elbow.rotation.x = 0.06; AL.sh.rotation.x = 1.35 + aim * 0.8; AL.sh.rotation.z = -0.42; AL.elbow.rotation.x = 0.35; }
      else if (tool === 3 || tool === 4) { AR.sh.rotation.x = 0.7 + aim * 0.3; AR.elbow.rotation.x = 0.9; }
      else if (tool === -1) { // segurando objeto (pegar)
        AR.sh.rotation.x = AL.sh.rotation.x = 1.35 + aim * 0.6;
        AR.sh.rotation.z = 0.18; AL.sh.rotation.z = -0.18;
        AR.elbow.rotation.x = AL.elbow.rotation.x = 0.25;
      }
      // soco (alternando os braços)
      if (a.pt > 0) {
        var pf = Math.sin((a.pt / 0.28) * Math.PI);
        var pa = a.ps > 0 ? AR : AL;
        pa.sh.rotation.x = (1.55 + aim * 0.5) * pf; pa.sh.rotation.z = 0; pa.elbow.rotation.x = 0.1 + (1 - pf) * 0.8;
        S.rotation.y += (a.ps > 0 ? -0.25 : 0.25) * pf;
      }
      // marretada: levanta acima da cabeça e desce com força
      if (a.ht > 0) {
        var hk = 1 - a.ht / 0.56, sw;
        if (hk < 0.42) sw = 0.55 + (hk / 0.42) * 2.45;            // levantar
        else if (hk < 0.58) sw = 3.0 - ((hk - 0.42) / 0.16) * 2.3; // golpe
        else sw = 0.7 - ((hk - 0.58) / 0.42) * 0.15;              // recuperar
        AR.sh.rotation.x = sw; AR.elbow.rotation.x = hk < 0.42 ? 0.6 : 0.15;
        AL.sh.rotation.x = sw - 0.1; AL.sh.rotation.z = -0.2; AL.elbow.rotation.x = hk < 0.42 ? 0.7 : 0.2;
        S.rotation.x += hk < 0.42 ? 0.12 * (hk / 0.42) : -0.3 * Math.sin(Math.min(1, (hk - 0.42) / 0.3) * Math.PI);
      }
      // arremesso (bomba / objeto)
      if (a.ta > 0) {
        var tf = a.ta / 0.28; // 1 -> 0
        AR.sh.rotation.x = 0.6 + 2.3 * Math.sin(tf * Math.PI * 0.5); AR.elbow.rotation.x = 0.3 + tf * 0.6;
        S.rotation.y += 0.25 * tf;
      }
      // recuo do tiro
      if (a.mz > 0 && tool === 2) AR.sh.rotation.x += 0.18 * (a.mz / 0.06);

      // cabeça olha para onde o jogador mira
      var yawDiff = (a.yaw || 0) - byaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      rig.headPivot.rotation.y = Math.max(-0.65, Math.min(0.65, yawDiff));
      rig.headPivot.rotation.x = Math.max(-0.55, Math.min(0.55, aim * 0.7));

      // ferramentas visíveis
      for (var ti = 1; ti < 5; ti++) if (rig.tools[ti]) rig.tools[ti].visible = (tool === ti);
      rig.muzzle.visible = a.mz > 0 && tool === 2;
      if (rig.muzzle.visible) rig.muzzle.rotation.y = Math.random() * Math.PI;
      // feixe do "pegar"
      rig.beam.visible = tool === -1;
      if (rig.beam.visible) {
        var bl = a.gd || 2.4;
        rig.beam.scale.set(1, bl, 1);
        rig.beam.position.set(0.0, 1.45 + Math.sin(aim) * bl * 0.5, -Math.cos(aim) * bl * 0.5);
        rig.beam.rotation.x = Math.PI / 2 + aim;
      }
    }
    function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
    function makeLabel(text, color) {
      var c = document.createElement('canvas'); c.width = 256; c.height = 64;
      var ctx = c.getContext('2d');
      ctx.fillStyle = 'rgba(12,16,22,0.7)'; roundRect(ctx, 3, 3, 250, 58, 12); ctx.fill();
      ctx.strokeStyle = hex(color); ctx.lineWidth = 3; roundRect(ctx, 3, 3, 250, 58, 12); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 30px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(text).slice(0, 16), 128, 34);
      var tex = new THREE.CanvasTexture(c);
      var spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
      spr.scale.set(1.5, 0.375, 1); spr.position.y = 2.15; spr.renderOrder = 999;
      spr.raycast = function () {};
      return spr;
    }
    function makeProxyProp(type, w, h, d) {
      var geo = GEO.unitBox, mat = MAT.crate, sc = [w, h, d];
      if (type === 'barrel') { geo = GEO.barrel; mat = MAT.barrel; sc = [1, 1, 1]; }
      else if (type === 'wood_crate') mat = MAT.crate;
      else if (type === 'brick') mat = MAT.brick;
      else if (type === 'cinder') mat = MAT.cinder;
      else if (type === 'plank') mat = MAT.plank;
      else if (type === 'glass_pane') mat = MAT.glass;
      else if (type === 'metal_crate') mat = MAT.metalCrate;
      var m = new THREE.Mesh(geo, mat); m.scale.set(sc[0] || 0.88, sc[1] || 0.88, sc[2] || 0.88); scene.add(m); return m;
    }
    function makeProxyBomb() {
      var bg = new THREE.Group();
      var box = new THREE.Mesh(GEO.bomb, MAT.bomb); bg.add(box); scene.add(bg); return bg;
    }

    // ---------- remote player lifecycle ----------
    function upsertRemote(p) {
      if (p.id == null || p.id === myId) return;
      var r = remotes.get(p.id);
      if (!r) {
        var color = (p.color != null) ? p.color : colorFor(p.id);
        var g = makeAvatar(); g.userData.remoteId = p.id;
        var label = makeLabel(p.name || 'Player', color); g.add(label);
        g.position.set(p.x || 0, p.y || 0, p.z || 0);
        scene.add(g);
        r = { id: p.id, group: g, label: label, color: color, name: p.name || 'Player', tx: p.x || 0, ty: p.y || 0, tz: p.z || 0, tyaw: p.bodyYaw || 0, last: performance.now(), deadUntil: 0,
              lastPos: null, lastPosT: 0,
              anim: { vx: 0, vy: 0, vz: 0, g: 1, c: 0, sp: 0, sl: 0, kt: 0, pt: 0, ps: 1, ht: 0, ta: 0, mz: 0, gr: 0, gd: 2.4, tool: 0, yaw: 0, pitch: 0, mb: 0, ph: 0 } };
        remotes.set(p.id, r);
        addScore(p.id, p.name, color);
        resendOwnedWorld(); // quem chegou agora passa a ver o que eu já criei
        updateBadge(); updateBoard();
      }
      if (p.name && p.name !== r.name) {
        r.name = p.name; r.group.remove(r.label); r.label = makeLabel(p.name, r.color); r.group.add(r.label);
        addScore(p.id, p.name, r.color); updateBoard();
      }
      if (p.x != null) r.tx = p.x; if (p.y != null) r.ty = p.y; if (p.z != null) r.tz = p.z; if (p.bodyYaw != null) r.tyaw = p.bodyYaw;
      var now = performance.now(), a = r.anim;
      if (p.vx != null) { a.vx = +p.vx || 0; a.vz = +p.vz || 0; a.vy = +p.vy || 0; }
      else if (r.lastPos && p.x != null) { // servidor antigo: estima a velocidade pela posição
        var dtp = Math.max(0.02, (now - r.lastPosT) / 1000);
        a.vx += ((p.x - r.lastPos[0]) / dtp - a.vx) * 0.5; a.vz += ((p.z - r.lastPos[2]) / dtp - a.vz) * 0.5; a.vy = (p.y - r.lastPos[1]) / dtp;
        a.g = Math.abs(p.y - r.lastPos[1]) < 0.02 ? 1 : 0;
      }
      if (p.x != null) { r.lastPos = [p.x, p.y, p.z]; r.lastPosT = now; }
      if (p.g != null) a.g = p.g ? 1 : 0;
      if (p.c != null) a.c = p.c ? 1 : 0;
      if (p.sp != null) a.sp = p.sp ? 1 : 0;
      if (p.sl != null) a.sl = +p.sl || 0;
      if (p.tool != null) a.tool = p.tool | 0;
      if (p.yaw != null) a.yaw = +p.yaw || 0;
      if (p.pitch != null) a.pitch = +p.pitch || 0;
      if (p.gr != null) a.gr = p.gr ? 1 : 0;
      if (p.gd != null) a.gd = +p.gd || 2.4;
      // ações: começam quando o timer remoto "pula" para cima (novo golpe)
      if (p.kt != null && p.kt > a.kt + 0.06) a.kt = +p.kt;
      if (p.pt != null && (p.pt > a.pt + 0.06 || (p.ps != null && p.ps !== a.ps && p.pt > 0.1))) { a.pt = +p.pt; a.ps = p.ps || 1; }
      if (p.ht != null && p.ht > a.ht + 0.06) a.ht = +p.ht;
      if (p.ta != null && p.ta > a.ta + 0.06) a.ta = +p.ta;
      r.last = now;
    }
    function removeRemote(id) {
      var r = remotes.get(id); if (r) { scene.remove(r.group); remotes.delete(id); }
      // remove o que esse jogador tinha criado
      var pre = id + ':';
      mpRemoteProps.forEach(function (m, k) { if (k.indexOf(pre) === 0) { scene.remove(m); mpRemoteProps.delete(k); } });
      mpRemoteBombs.forEach(function (m, k) { if (k.indexOf(pre) === 0) { scene.remove(m); mpRemoteBombs.delete(k); } });
      updateBadge(); updateBoard();
    }
    function clearRemotes() {
      Array.from(remotes.keys()).forEach(removeRemote);
      mpRemoteProps.forEach(function (m) { scene.remove(m); }); mpRemoteProps.clear();
      mpRemoteBombs.forEach(function (m) { scene.remove(m); }); mpRemoteBombs.clear();
      scores.forEach(function (_, id) { if (id !== myId) scores.delete(id); });
      updateBoard();
    }
    function resendOwnedWorld() {
      if (!connected) return;
      mpOwnedProps.forEach(function (p, id) {
        if (!p.alive) return;
        send({ t: 'propNew', netId: id, owner: myId, type: p.type, x: p.x, y: p.y, z: p.z, w: p.hx * 2, h: p.hy * 2, d: p.hz * 2 });
      });
    }

    // ---------- networking ----------
    function scheduleRetry() {
      if (!wantConnected) return;
      clearTimeout(retryTimer);
      retryCount++;
      var delay = Math.min(10000, 1500 * retryCount);
      setStatus(retryCount <= 2 ? 'Conectando… (o servidor pode levar ~1 min para acordar)' : 'Tentando de novo em ' + Math.round(delay / 1000) + 's… (tentativa ' + retryCount + ')', '#ffd54f');
      retryTimer = setTimeout(openSocket, delay);
    }
    function connect() {
      if (!serverUrl) { toast('MP: defina o servidor (ex: wss://seu-servidor.onrender.com)'); openPanel(); return; }
      wantConnected = true; retryCount = 0;
      openSocket();
    }
    function openSocket() {
      clearTimeout(retryTimer);
      if (ws) { try { ws.onclose = null; ws.close(); } catch (e) {} ws = null; }
      setStatus('Conectando…', '#ffd54f');
      var sock;
      try { sock = new WebSocket(serverUrl); } catch (e) { setStatus('URL inválida', '#ff7043'); wantConnected = false; return; }
      ws = sock;
      var opened = false;
      var openTimeout = setTimeout(function () { if (!opened) { try { sock.close(); } catch (e) {} } }, 15000);
      sock.onopen = function () {
        opened = true; clearTimeout(openTimeout);
        connected = true; myId = null; retryCount = 0;
        setStatus('Conectado', '#9ccc65');
        send({ t: 'join', name: playerName });
        updateBadge();
      };
      sock.onclose = function () {
        clearTimeout(openTimeout);
        if (ws !== sock) return;
        var was = connected;
        connected = false; clearRemotes(); updateBadge();
        if (wantConnected) { if (was) toast('MP: conexão perdida, reconectando…'); scheduleRetry(); }
        else setStatus('Desconectado', '#ff7043');
      };
      sock.onerror = function () { /* onclose cuida da reconexão */ };
      sock.onmessage = function (ev) { var m; try { m = JSON.parse(ev.data); } catch (e) { return; } handle(m); };
    }
    function disconnect() {
      wantConnected = false; clearTimeout(retryTimer);
      if (ws) { try { ws.close(); } catch (e) {} }
      connected = false; clearRemotes(); setStatus('Desconectado', '#ff7043'); updateBadge();
    }
    function send(obj) { if (ws && connected && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

    function handle(m) {
      if (!m || !m.t) return;
      var now = performance.now();
      if (m.t === 'welcome') { myId = m.id; if (m.color != null) myColor = m.color; addScore(myId, playerName, myColor); updateBoard(); resendOwnedWorld(); }
      else if (m.t === 'roster') { (m.players || []).forEach(upsertRemote); updateBoard(); }
      else if (m.t === 'state') { var rr0 = remotes.get(m.id); if (rr0 && rr0.hasPose) { m = { id: m.id, name: m.name, color: m.color }; } upsertRemote(m); }
      else if (m.t === 'pose') { m.id = (m.from != null ? m.from : m.id); if (m.id == null) return; upsertRemote(m); var rr1 = remotes.get(m.id); if (rr1) rr1.hasPose = true; }
      else if (m.t === 'leave') { removeRemote(m.id); }
      else if (m.t === 'shot') { var rs = remotes.get(m.from); if (rs) rs.anim.mz = 0.06; }
      else if (m.t === 'hit') { if (m.to === myId) mpApplyDamage(m.from, m.dmg, m.weapon, m); }
      else if (m.t === 'died') {
        if (m.victim === myId) return; // já tratado localmente
        var v = scores.get(m.victim), k = scores.get(m.killer);
        if (v) v.deaths++;
        if (k && m.killer !== m.victim) k.kills++;
        var rv = remotes.get(m.victim); if (rv) { rv.deadUntil = now + 3000; rv.group.visible = false; }
        killFeed(m.killer === m.victim || !k ? ((v ? v.name : '?') + ' se explodiu') : (k.name + ' eliminou ' + (v ? v.name : '?')));
        updateBoard();
      }
      else if (m.t === 'propNew') {
        var key = rkey(m.owner != null ? m.owner : m.from, m.netId);
        var ex = mpRemoteProps.get(key);
        if (ex) { ex.position.set(m.x, m.y, m.z); return; }
        if (mpRemoteProps.size > 400) return;
        var pr = makeProxyProp(m.type, m.w, m.h, m.d); pr.position.set(m.x, m.y, m.z); mpRemoteProps.set(key, pr);
      }
      else if (m.t === 'propUpd') { var pr2 = mpRemoteProps.get(rkey(m.owner, m.netId)); if (pr2) { pr2.position.set(m.x, m.y, m.z); pr2.quaternion.set(m.qx || 0, m.qy || 0, m.qz || 0, m.qw != null ? m.qw : 1); } }
      else if (m.t === 'propDel') { var k3 = rkey(m.owner, m.netId), pr3 = mpRemoteProps.get(k3); if (pr3) { scene.remove(pr3); mpRemoteProps.delete(k3); } }
      else if (m.t === 'bombNew') { var kb = rkey(m.owner, m.netId); if (mpRemoteBombs.has(kb)) return; var bm = makeProxyBomb(); bm.position.set(m.x, m.y, m.z); mpRemoteBombs.set(kb, bm); }
      else if (m.t === 'bombUpd') { var bm2 = mpRemoteBombs.get(rkey(m.owner, m.netId)); if (bm2) bm2.position.set(m.x, m.y, m.z); }
      else if (m.t === 'bombDel') { var kb3 = rkey(m.owner, m.netId), bm3 = mpRemoteBombs.get(kb3); if (bm3) { scene.remove(bm3); mpRemoteBombs.delete(kb3); } }
      else if (m.t === 'explode') {
        try { _triggerExplosion(m.x, m.y, m.z, m.r, m.f); } catch (e) {}
        mpExplosionDamageLocal(m.x, m.y, m.z, m.r, m.f, m.owner);
        mpRemoteBombs.forEach(function (b, id) { if (Math.hypot(b.position.x - m.x, b.position.y - m.y, b.position.z - m.z) < 1.6) { scene.remove(b); mpRemoteBombs.delete(id); } });
      }
      updateBadge();
    }

    // ---------- COMBAT ----------
    function remoteGroups() { var g = []; remotes.forEach(function (r) { if (r.group && r.group.visible) g.push(r.group); }); return g; }
    function mpRaycastPlayers(maxDist) {
      var groups = remoteGroups();
      if (!groups.length) return null;
      var origin = new THREE.Vector3(player.x, player.smoothY + player.eyeHeight, player.z);
      var dir = getLookDir(new THREE.Vector3());
      var oldFar = raycaster.far;
      raycaster.set(origin, dir); raycaster.far = maxDist;
      var hits = raycaster.intersectObjects(groups, true);
      raycaster.far = oldFar;
      if (hits.length) {
        // não atravessa paredes/props: compara com o mundo
        try {
          var wh = raycastWorld(maxDist);
          if (wh && wh.distance < hits[0].distance - 0.05) return null;
          var sh = raycastStaticPoint(maxDist);
          if (sh && sh.distance < hits[0].distance - 0.05) return null;
        } catch (e) {}
        var o = hits[0].object;
        while (o && (o.userData.remoteId === undefined || o.userData.remoteId === null)) o = o.parent;
        if (o) return { id: o.userData.remoteId, point: hits[0].point, distance: hits[0].distance };
      }
      return null;
    }
    function mpOnFire(weapon) {
      if (!connected || !player.alive) return;
      send({ t: 'shot' });
      var hit = mpRaycastPlayers(65);
      if (hit) {
        send({ t: 'hit', to: hit.id, from: myId, dmg: 32, weapon: weapon, x: hit.point.x, y: hit.point.y, z: hit.point.z });
        try { spawnTracer(hit.point); flashHitmarker(); spawnSparks(hit.point.x, hit.point.y, hit.point.z, 6, 0xff3b3b, 5); } catch (e) {}
      }
    }
    function mpMelee() {
      if (!connected || !player.alive) return;
      var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      var ox = player.x + fx * 0.9, oy = player.y + 0.95, oz = player.z + fz * 0.9;
      remotes.forEach(function (r) {
        if (!r.group || !r.group.visible) return;
        var d = Math.hypot(r.group.position.x - ox, (r.group.position.y + 0.95) - oy, r.group.position.z - oz);
        if (d < 2.0) {
          send({ t: 'hit', to: r.id, from: myId, dmg: 30, weapon: 'kick', x: r.group.position.x, y: r.group.position.y + 1, z: r.group.position.z });
          try { flashHitmarker(); } catch (e) {}
        }
      });
    }
    function mpApplyDamage(attacker, dmg, weapon, pt) {
      if (!player.alive || player.mpDead) return;
      dmg = Math.max(0, Math.min(100, +dmg || 0));
      player.hp -= dmg; showDamageFlash();
      try { haptic(40, 200); addShake(0.25); } catch (e) {}
      if (player.hp <= 0) { player.hp = 0; mpDie(attacker); }
    }
    function mpDie(killer) {
      if (player.mpDead) return;
      player.alive = false; player.mpDead = true; player.mpRespawnAt = performance.now() + 3000;
      var me = scores.get(myId); if (me) me.deaths++;
      var k = scores.get(killer); if (k && killer !== myId) k.kills++;
      updateBoard();
      showDead(killer);
      send({ t: 'died', victim: myId, killer: killer });
    }
    function mpRespawn() {
      player.hp = player.maxHp; player.alive = true; player.mpDead = false;
      var a = Math.random() * Math.PI * 2, rr = 3 + Math.random() * 6;
      player.x = Math.cos(a) * rr; player.z = 14.5 - Math.abs(Math.sin(a) * rr); player.y = 0; player.vx = player.vy = player.vz = 0;
      player.yaw = 0; player.pitch = -0.04; player.bodyYaw = 0;
      hideDead();
    }
    function mpExplosionDamageLocal(x, y, z, r, f, attacker) {
      if (!player.alive || !connected) return;
      var distP = Math.hypot(player.x - x, (player.y + 1) - y, player.z - z);
      if (distP < r) { var dmg = Math.round((1 - distP / r) * 80); if (dmg > 0) mpApplyDamage(attacker, dmg, 'explosion', { x: x, y: y, z: z }); }
    }

    // ---------- wrap game functions (additive netcode) ----------
    var _createProp = createProp, _throwBomb = throwBomb, _firePistol = firePistol,
        _executeKickImpact = executeKickImpact, _triggerExplosion = triggerExplosion,
        _spawnItemAtAim = (typeof spawnItemAtAim === 'function') ? spawnItemAtAim : null;

    if (_spawnItemAtAim) {
      spawnItemAtAim = function () {
        mpSpawningByPlayer = true;
        try { return _spawnItemAtAim.apply(this, arguments); } finally { mpSpawningByPlayer = false; }
      };
    }
    createProp = function (type, x, y, z, w, h, d, startSleeping) {
      var p = _createProp(type, x, y, z, w, h, d, startSleeping);
      // só sincroniza o que o JOGADOR criou (não o mapa padrão, que todo mundo já tem)
      if (p && mpSpawningByPlayer) {
        p.netId = mpNextPropId++; mpOwnedProps.set(p.netId, p);
        if (connected) send({ t: 'propNew', netId: p.netId, owner: myId, type: type, x: p.x, y: p.y, z: p.z, w: p.hx * 2, h: p.hy * 2, d: p.hz * 2 });
      }
      return p;
    };
    throwBomb = function () {
      _throwBomb();
      var b = bombs[bombs.length - 1];
      if (b && !b.netId) { b.netId = mpNextBombId++; mpOwnedBombs.set(b.netId, b); if (connected) send({ t: 'bombNew', netId: b.netId, owner: myId, x: b.x, y: b.y, z: b.z }); }
    };
    firePistol = function () { _firePistol(); mpOnFire('pistol'); };
    executeKickImpact = function () { _executeKickImpact(); mpMelee(); };
    if (typeof executeMeleeHit === 'function') {
      var _executeMeleeHit = executeMeleeHit;
      executeMeleeHit = function (range, dmg, impulse, isHeavy) {
        _executeMeleeHit(range, dmg, impulse, isHeavy);
        if (!connected || !player.alive) return;
        var hit = mpRaycastPlayers(range + 0.4);
        if (hit) {
          send({ t: 'hit', to: hit.id, from: myId, dmg: isHeavy ? 60 : 20, weapon: isHeavy ? 'hammer' : 'punch', x: hit.point.x, y: hit.point.y, z: hit.point.z });
          try { flashHitmarker(); spawnSparks(hit.point.x, hit.point.y, hit.point.z, isHeavy ? 10 : 5, 0xff3b3b, 5); } catch (e) {}
        }
      };
    }
    triggerExplosion = function (x, y, z, r, f) {
      _triggerExplosion(x, y, z, r, f);
      if (connected) send({ t: 'explode', x: x, y: y, z: z, r: r, f: f, owner: myId });
      mpExplosionDamageLocal(x, y, z, r, f, myId);
    };

    // envia o estado local a ~20 Hz
    // Envia a 20 Hz uma mensagem 'pose' (posição + animação). Ela passa pelo repasse genérico,
    // então funciona até com a versão antiga do servidor. A 'state' (só posição) vai a 4 Hz
    // para o servidor saber onde cada um está quando alguém novo entra.
    var poseCount = 0;
    setInterval(function () {
      if (!connected || !player || myId == null) return;
      var f2 = function (v) { return Math.round((+v || 0) * 100) / 100; };
      var base = { x: +player.x.toFixed(3), y: +player.y.toFixed(3), z: +player.z.toFixed(3), yaw: +player.yaw.toFixed(3), bodyYaw: +(player.bodyYaw || 0).toFixed(3), pitch: +player.pitch.toFixed(3), tool: player.tool };
      if (poseCount++ % 5 === 0) send(Object.assign({ t: 'state' }, base));
      send(Object.assign({ t: 'pose', id: myId, name: playerName, color: myColor }, base, {
        vx: f2(player.vx), vy: f2(player.vy), vz: f2(player.vz), g: player.grounded ? 1 : 0, c: player.crouching ? 1 : 0, sp: player.sprinting ? 1 : 0,
        sl: f2(Math.max(0, player.slideTimer)), kt: f2(Math.max(0, player.kickTimer)), pt: f2(Math.max(0, player.punchTimer)), ps: player.punchSide > 0 ? 1 : -1,
        ht: f2(Math.max(0, player.hammerTimer)), ta: f2(Math.max(0, player.throwAnim)), gr: (typeof grabState !== 'undefined' && grabState.target) ? 1 : 0,
        gd: (typeof grabState !== 'undefined') ? f2(grabState.dist) : 2.4 }));
    }, 50);

    // ---------- interpolation + world sync loop ----------
    var lastTick = performance.now();
    function tick() {
      var now = performance.now();
      var tickDt = Math.min(0.1, Math.max(0.001, (now - lastTick) / 1000)); lastTick = now;
      remotes.forEach(function (r) {
        if (now - r.last > 10000) { removeRemote(r.id); return; }
        if (r.deadUntil && now >= r.deadUntil) { r.deadUntil = 0; r.group.visible = true; }
        var g = r.group;
        g.position.x += (r.tx - g.position.x) * 0.25;
        g.position.y += (r.ty - g.position.y) * 0.25;
        g.position.z += (r.tz - g.position.z) * 0.25;
        var dy = r.tyaw - g.rotation.y;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        g.rotation.y += dy * 0.25;
        try { animateRemote(r, tickDt, now / 1000); } catch (e) {}
      });
      if (now - mpLastSync > 80) {
        mpLastSync = now;
        mpOwnedProps.forEach(function (p, id) {
          if (!p.alive || props.indexOf(p) === -1) { if (connected) send({ t: 'propDel', netId: id, owner: myId }); mpOwnedProps.delete(id); return; }
          if (!connected) return;
          var sig = p.x.toFixed(2) + ',' + p.y.toFixed(2) + ',' + p.z.toFixed(2) + ',' + p.qx.toFixed(2) + ',' + p.qy.toFixed(2) + ',' + p.qz.toFixed(2);
          if (sig === p._mpSig) return; p._mpSig = sig;
          send({ t: 'propUpd', netId: id, owner: myId, x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3), qx: +p.qx.toFixed(4), qy: +p.qy.toFixed(4), qz: +p.qz.toFixed(4), qw: +p.qw.toFixed(4) });
        });
        mpOwnedBombs.forEach(function (b, id) {
          if (bombs.indexOf(b) === -1) { if (connected) send({ t: 'bombDel', netId: id, owner: myId }); mpOwnedBombs.delete(id); return; }
          if (connected) send({ t: 'bombUpd', netId: id, owner: myId, x: +b.x.toFixed(3), y: +b.y.toFixed(3), z: +b.z.toFixed(3) });
        });
      }
      if (hpFill) {
        var pct = Math.max(0, Math.min(100, player.hp)) / player.maxHp * 100;
        hpFill.style.width = pct + '%';
        hpFill.style.background = pct > 50 ? 'linear-gradient(90deg,#4caf50,#8bc34a)' : pct > 25 ? 'linear-gradient(90deg,#ffb300,#ffca28)' : 'linear-gradient(90deg,#e53935,#ef5350)';
        hpTx.textContent = 'HP ' + Math.ceil(player.hp);
        var show = connected ? 'block' : 'none'; hpBar.style.display = show; hpTx.style.display = show;
      }
      if (player.mpDead && now >= player.mpRespawnAt) mpRespawn();
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);

    // ---------- UI ----------
    var css = '' +
      '#mp-ui{position:fixed;top:calc(max(10px, env(safe-area-inset-top)) + 42px);right:max(12px, env(safe-area-inset-right));z-index:9999;font-family:sans-serif;color:#f3f5f8;text-align:left;}' +
      '#mp-toggle{display:flex;align-items:center;gap:8px;background:rgba(16,21,28,0.8);border:1px solid rgba(255,255,255,0.18);border-radius:9px;padding:7px 11px;font-size:12px;font-weight:800;cursor:pointer;user-select:none;-webkit-user-select:none;margin-left:auto;width:max-content;}' +
      '#mp-dot{width:10px;height:10px;border-radius:50%;background:#ff7043;box-shadow:0 0 6px #ff7043;}' +
      '#mp-panel{display:none;margin-top:6px;width:270px;max-height:calc(100vh - 110px);overflow:auto;background:rgba(18,22,30,0.96);border:1px solid #2c3543;border-radius:12px;padding:12px;box-shadow:0 8px 30px rgba(0,0,0,0.5);}' +
      '#mp-panel h3{margin:0 0 6px;font-size:15px;}' +
      '#mp-panel label{display:block;font-size:11px;opacity:0.7;margin:7px 0 3px;}' +
      '#mp-panel input{width:100%;box-sizing:border-box;background:#0e131b;border:1px solid #2c3543;border-radius:8px;color:#fff;padding:8px;font-size:13px;-webkit-user-select:text;user-select:text;}' +
      '#mp-btns{display:flex;gap:8px;margin-top:10px;}' +
      '.mp-btn{flex:1;border:none;border-radius:8px;padding:9px;font-size:13px;cursor:pointer;}' +
      '#mp-connect{background:#4fc3f7;color:#06202c;font-weight:700;}' +
      '#mp-disconnect{background:#2c3543;color:#f3f5f8;}' +
      '#mp-status{margin-top:8px;font-size:12px;line-height:1.35;}' +
      '#mp-board{margin-top:8px;font-size:12px;border-top:1px solid #2c3543;padding-top:6px;}' +
      '.mp-row{display:flex;justify-content:space-between;padding:2px 0;}' +
      '.mp-row .nm{display:flex;align-items:center;gap:6px;}' +
      '.mp-row .sw{width:9px;height:9px;border-radius:2px;}' +
      '#mp-hp{position:fixed;left:50%;top:calc(max(10px, env(safe-area-inset-top)) + 4px);transform:translateX(-50%);width:200px;height:14px;background:rgba(0,0,0,0.45);border:1px solid #2c3543;border-radius:8px;overflow:hidden;z-index:50;pointer-events:none;display:none;}' +
      '#mp-hp-fill{height:100%;width:100%;background:linear-gradient(90deg,#4caf50,#8bc34a);transition:width .15s,background .2s;}' +
      '#mp-hp-tx{position:fixed;left:50%;top:calc(max(10px, env(safe-area-inset-top)) + 5px);transform:translateX(-50%);font:700 10px sans-serif;color:#fff;z-index:51;pointer-events:none;text-shadow:0 1px 2px #000;display:none;}' +
      '#mp-dmg{position:fixed;inset:0;pointer-events:none;z-index:40;opacity:0;transition:opacity .25s;background:radial-gradient(circle at center,transparent 55%,rgba(255,0,0,0.55) 100%);}' +
      '#mp-dead{position:fixed;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;background:rgba(50,0,0,0.6);z-index:9000;color:#fff;font-family:sans-serif;pointer-events:none;text-align:center;}' +
      '#mp-dead .big{font-size:34px;font-weight:800;letter-spacing:1px;}' +
      '#mp-dead .sm{font-size:15px;opacity:0.85;margin-top:8px;}' +
      '#mp-feed{position:fixed;top:calc(max(10px, env(safe-area-inset-top)) + 26px);left:50%;transform:translateX(-50%);z-index:9000;font:600 13px sans-serif;color:#fff;text-shadow:0 1px 3px #000;pointer-events:none;text-align:center;}' +
      '#mp-hint{margin-top:8px;font-size:10px;opacity:0.55;line-height:1.4;}';
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

    var ui = document.createElement('div'); ui.id = 'mp-ui';
    ui.innerHTML =
      '<div id="mp-toggle"><span id="mp-dot"></span><span id="mp-count">MP</span></div>' +
      '<div id="mp-panel">' +
      '<h3>Multiplayer</h3>' +
      '<label>Servidor</label>' +
      '<input id="mp-url" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="wss://seu-servidor.onrender.com">' +
      '<label>Seu nome</label>' +
      '<input id="mp-name" type="text" autocomplete="off" maxlength="16" placeholder="Player">' +
      '<div id="mp-btns">' +
      '<button id="mp-connect" class="mp-btn">Conectar</button>' +
      '<button id="mp-disconnect" class="mp-btn">Sair</button>' +
      '</div>' +
      '<div id="mp-status">Desconectado</div>' +
      '<div id="mp-board"></div>' +
      '<div id="mp-hint">Todos precisam usar o MESMO servidor. Placar: abates/mortes.</div>' +
      '</div>';
    document.body.appendChild(ui);

    var hpBar = document.createElement('div'); hpBar.id = 'mp-hp'; hpBar.innerHTML = '<div id="mp-hp-fill"></div>'; document.body.appendChild(hpBar);
    var hpTx = document.createElement('div'); hpTx.id = 'mp-hp-tx'; hpTx.textContent = 'HP 100'; document.body.appendChild(hpTx);
    var dmgEl = document.createElement('div'); dmgEl.id = 'mp-dmg'; document.body.appendChild(dmgEl);
    var deadEl = document.createElement('div'); deadEl.id = 'mp-dead'; deadEl.innerHTML = '<div class="big">VOCÊ MORREU</div><div class="sm" id="mp-dead-sub">Reaparecendo…</div>'; document.body.appendChild(deadEl);
    var feedEl = document.createElement('div'); feedEl.id = 'mp-feed'; document.body.appendChild(feedEl);

    var dot = document.getElementById('mp-dot'), count = document.getElementById('mp-count'),
      panel = document.getElementById('mp-panel'), urlIn = document.getElementById('mp-url'),
      nameIn = document.getElementById('mp-name'), statusEl = document.getElementById('mp-status'),
      hpFill = document.getElementById('mp-hp-fill'), boardEl = document.getElementById('mp-board');
    urlIn.value = serverUrl; nameIn.value = playerName;

    function setStatus(t, c) { if (statusEl) statusEl.textContent = t; if (dot) { dot.style.background = c || '#ff7043'; dot.style.boxShadow = '0 0 6px ' + (c || '#ff7043'); } }
    function updateBadge() { if (count) count.textContent = connected ? ('MP · ' + (remotes.size + 1) + ' online') : 'MP'; }
    function openPanel() { panel.style.display = 'block'; }
    function updateBoard() {
      if (!boardEl) return;
      var rows = '';
      scores.forEach(function (s, id) {
        if (id !== myId && !remotes.has(id)) return;
        var me = (id === myId) ? ' (você)' : '';
        rows += '<div class="mp-row"><span class="nm"><span class="sw" style="background:' + hex(s.color || 0x888888) + '"></span>' + esc(s.name || 'Player') + me + '</span><span>' + s.kills + ' / ' + s.deaths + '</span></div>';
      });
      boardEl.innerHTML = rows || '<div style="opacity:.5">sem jogadores</div>';
    }
    function showDamageFlash() { dmgEl.style.opacity = '0.55'; setTimeout(function () { dmgEl.style.opacity = '0'; }, 120); }
    function showDead(killer) {
      var k = scores.get(killer); deadEl.style.display = 'flex';
      document.getElementById('mp-dead-sub').textContent = (killer === myId ? 'Você se explodiu' : ('Eliminado por ' + (k ? k.name : 'o mundo'))) + ' — reaparecendo…';
    }
    function hideDead() { deadEl.style.display = 'none'; }
    function killFeed(text) { var d = document.createElement('div'); d.textContent = text; feedEl.appendChild(d); setTimeout(function () { d.style.transition = 'opacity .5s'; d.style.opacity = '0'; }, 2500); setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 3100); }

    function stop(e) { e.stopPropagation(); }
    ['touchstart', 'touchend', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'keyup', 'click'].forEach(function (ev) { ui.addEventListener(ev, stop, false); });
    document.getElementById('mp-toggle').addEventListener('click', function () { panel.style.display = (panel.style.display === 'block') ? 'none' : 'block'; if (document.pointerLockElement) try { document.exitPointerLock(); } catch (e) {} });
    document.getElementById('mp-connect').addEventListener('click', function () {
      serverUrl = normalizeUrl(urlIn.value); urlIn.value = serverUrl;
      playerName = (nameIn.value.trim() || playerName).slice(0, 16); nameIn.value = playerName;
      lsSet(STORE_URL, serverUrl); lsSet(STORE_NAME, playerName);
      connect();
    });
    document.getElementById('mp-disconnect').addEventListener('click', function () { disconnect(); });

    var toastTimer = null;
    function toast(msg) {
      try { if (typeof showToast === 'function') { showToast(msg); return; } } catch (e) {}
      var t = document.getElementById('toast'); if (!t) return;
      t.textContent = msg; t.style.opacity = '1'; clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.style.opacity = '0'; }, 1800);
    }

    // debug/teste
    window.__caosboxMP = { state: function () { return { connected: connected, myId: myId, remotes: remotes.size, hp: player.hp, alive: player.alive, props: mpRemoteProps.size, scores: Array.from(scores.entries()) }; }, connect: connect, disconnect: disconnect,
      remotes: function () { var o = []; remotes.forEach(function (r) { o.push({ id: r.id, x: r.group.position.x, y: r.group.position.y, z: r.group.position.z, visible: r.group.visible }); }); return o; } };

    updateBadge(); updateBoard();
    // conecta sozinho se já houver servidor configurado (padrão embutido no APK)
    if (serverUrl) connect();
    console.log('[CaosBox MP v3] loaded, server=' + serverUrl);
  } catch (err) {
    try { console.error('[CaosBox MP v3] init failed:', err); } catch (e) {}
  }
})();
