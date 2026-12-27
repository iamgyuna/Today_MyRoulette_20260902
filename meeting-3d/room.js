/* 3D 회의실. three.min.js(전역 THREE)를 쓰고, 전역 Room 하나만 내보낸다.
   Room.init(canvas, {night, still, onFrame, onBoardTap}) → 실패하면 false
   Room.speak(id|null, "think"|"talk")  Room.board({agenda, phase, notes, conclusion})
   Room.view("room"|"board")  Room.gavel()  Room.party()  Room.grow(0..1)  Room.night(bool) */
const Room = (() => {
  "use strict";

  const SEATS = {
    gpt: { angle: -58, color: "#12a37c", name: "GPT", eye: "#d9fff2" },
    gemini: { angle: 0, color: "#3f7cf4", name: "Gemini", eye: "#dfe9ff" },
    claude: { angle: 58, color: "#e07a4f", name: "Claude", eye: "#ffe9dc" },
  };
  const INK = "#15141a";
  const YELLOW = "#ffd200";
  const TITLE = '"Black Han Sans", sans-serif';
  const BODY = '"Noto Sans KR", sans-serif';

  let renderer, scene, camera, clock, canvas, opt;
  let sun, hemi, front, wallMat, roofMat, skyMat, nearMat, ring, orb, gavel, boardTex, boardCtx, boardMesh, confetti;
  const people = {};
  const state = { who: null, mode: "talk", view: "room", grow: 0, night: false, hit: -1, party: -1, dirty: true };
  const eye = { pos: null, look: null, px: 0, py: 0 };

  const rad = (d) => (d * Math.PI) / 180;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  // 항상 같은 도시가 나오도록 씨앗 있는 난수를 쓴다
  const seeded = (seed) => () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  function mat(color, rough = 0.6, extra = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, envMapIntensity: 0.55, ...extra });
  }

  function mesh(geo, material, x = 0, y = 0, z = 0, cast = true) {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    m.castShadow = cast;
    m.receiveShadow = true;
    return m;
  }

  function roundBox(w, h, d, r) {
    const a = w / 2 - r, b = h / 2 - r, s = new THREE.Shape();
    s.absarc(a, b, 0.001, 0, Math.PI / 2);
    s.absarc(-a, b, 0.001, Math.PI / 2, Math.PI);
    s.absarc(-a, -b, 0.001, Math.PI, Math.PI * 1.5);
    s.absarc(a, -b, 0.001, Math.PI * 1.5, Math.PI * 2);
    const g = new THREE.ExtrudeGeometry(s, {
      depth: Math.max(d - 2 * r, 0.001), bevelEnabled: true, bevelSize: r, bevelThickness: r, bevelSegments: 6, curveSegments: 4,
    });
    g.center();
    return g;
  }

  function paint(w, h, draw) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    draw(ctx, w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }

  /* ---------------------------------------------------------- 창밖 도시 */

  function skyTexture(night) {
    return paint(2048, 1024, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h * 0.72);
      (night
        ? [[0, "#141a3c"], [0.55, "#3b3566"], [1, "#a4627a"]]
        : [[0, "#5c9bdc"], [0.45, "#a9c7e4"], [0.75, "#ffd3a1"], [1, "#ffb27a"]]
      ).forEach(([p, col]) => g.addColorStop(p, col));
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      const rnd = seeded(77);

      if (night) {
        c.fillStyle = "#fff";
        for (let i = 0; i < 160; i++) {
          c.globalAlpha = 0.2 + rnd() * 0.7;
          c.fillRect(rnd() * w, rnd() * h * 0.42, 2.4, 2.4);
        }
        c.globalAlpha = 1;
      }

      const sx = w * 0.3, sy = night ? h * 0.27 : h * 0.5;
      const glow = c.createRadialGradient(sx, sy, 10, sx, sy, night ? 170 : 420);
      glow.addColorStop(0, night ? "rgba(255,250,230,.5)" : "rgba(255,246,214,1)");
      glow.addColorStop(1, "rgba(255,220,160,0)");
      c.fillStyle = glow;
      c.fillRect(0, 0, w, h);
      c.fillStyle = night ? "#fff8e2" : "#fffbe9";
      c.beginPath();
      c.arc(sx, sy, night ? 34 : 60, 0, 7);
      c.fill();

      // 구름
      c.fillStyle = night ? "rgba(190,170,210,.16)" : "rgba(255,255,255,.62)";
      [[0.12, 0.24, 1.1], [0.52, 0.18, 1.4], [0.8, 0.3, 1], [0.68, 0.4, 0.7]].forEach(([x, y, s]) => {
        for (let i = 0; i < 6; i++) {
          c.beginPath();
          c.ellipse(w * x + (i - 2.5) * 52 * s, h * y + Math.sin(i * 1.9) * 9 * s, 62 * s, (26 - Math.abs(i - 2.5) * 5) * s, 0, 0, 7);
          c.fill();
        }
      });

      // 산줄기
      const ridge = (base, amp, col, k) => {
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(0, h);
        for (let x = 0; x <= w; x += 8) {
          c.lineTo(x, base - (Math.sin(x * 0.0031 * k + k) * 0.6 + Math.sin(x * 0.0083 * k + 2) * 0.28 + Math.sin(x * 0.021 + k) * 0.08) * amp);
        }
        c.lineTo(w, h);
        c.fill();
      };
      ridge(h * 0.6, 74, night ? "#4a3f6b" : "#d9a99a", 1);
      ridge(h * 0.64, 60, night ? "#3b3459" : "#c08f8e", 1.7);

      // 남산과 타워
      const tx = w * 0.656, ty = h * 0.6;
      c.fillStyle = night ? "#322c4c" : "#a87b80";
      c.beginPath();
      c.ellipse(tx, h * 0.72, 330, 128, 0, Math.PI, 0);
      c.fill();
      c.save();
      c.translate(tx, ty + 22);
      c.scale(0.72, 0.72);
      c.fillRect(-9, -150, 18, 170);
      c.beginPath();
      c.moveTo(-34, -150);
      c.lineTo(34, -150);
      c.lineTo(25, -190);
      c.lineTo(-25, -190);
      c.fill();
      c.fillRect(-5, -254, 10, 66);
      c.fillRect(-1.5, -290, 3, 40);
      if (night) {
        c.fillStyle = YELLOW;
        c.fillRect(-28, -172, 56, 7);
      }
      c.restore();

      blocks(c, w, h, rnd, { y: 0.66, min: 34, max: 130, wide: [30, 66], fill: night ? "#292541" : "#95727f", lit: night ? 0.34 : 0, light: "#ffd98a" });
    });
  }

  function nearTexture(night) {
    return paint(2048, 1024, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      blocks(c, w, h, seeded(4242), { y: 0.9, min: 120, max: 470, wide: [92, 176], fill: night ? "#1b1930" : "#6f5a74", side: night ? "#141226" : "#5b4a63", lit: night ? 0.42 : 0.16, light: night ? "#ffd27a" : "#ffe3b0", gap: 0.32 });
    });
  }

  function blocks(c, w, h, rnd, o) {
    for (let x = -20; x < w; ) {
      const bw = o.wide[0] + rnd() * (o.wide[1] - o.wide[0]);
      const bh = o.min + rnd() ** 1.6 * (o.max - o.min);
      if (rnd() > (o.gap || 0)) {
        const top = h * o.y - bh;
        c.fillStyle = o.fill;
        c.fillRect(x, top, bw, h);
        if (rnd() > 0.55) c.fillRect(x + bw * 0.3, top - 20, bw * 0.4, 22);
        if (o.side) {
          c.fillStyle = o.side;
          c.fillRect(x + bw * 0.72, top, bw * 0.28, h);
        }
        const step = bw > 80 ? 17 : 11;
        for (let wy = top + 12; wy < h; wy += step + 3) {
          for (let wx = x + 9; wx < x + bw - 9; wx += step) {
            if (rnd() < o.lit) {
              c.fillStyle = o.light;
              c.globalAlpha = 0.45 + rnd() * 0.5;
              c.fillRect(wx, wy, step * 0.52, step * 0.55);
              c.globalAlpha = 1;
            } else if (o.side) {
              c.fillStyle = "rgba(255,255,255,.07)";
              c.fillRect(wx, wy, step * 0.52, step * 0.55);
            }
          }
        }
      }
      x += bw + 3 + rnd() * 10;
    }
  }

  /* ---------------------------------------------------------- 방 */

  function buildRoom() {
    skyMat = new THREE.MeshBasicMaterial({ toneMapped: false });
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(64, 32), skyMat);
    sky.position.set(0, 5.2, -34);
    scene.add(sky);
    nearMat = new THREE.MeshBasicMaterial({ transparent: true, toneMapped: false });
    const near = new THREE.Mesh(new THREE.PlaneGeometry(40, 20), nearMat);
    near.position.set(0, 0.9, -19);
    scene.add(near);

    // 마루
    const wood = paint(1024, 1024, (c, w, h) => {
      const rnd = seeded(9);
      for (let y = 0; y < 8; y++) {
        for (let x = -1; x < 3; x++) {
          const l = 30 + rnd() * 9;
          c.fillStyle = `hsl(${22 + rnd() * 5} 42% ${l}%)`;
          const px = x * 420 + (y % 2) * 210;
          c.fillRect(px, y * 128, 418, 126);
          c.strokeStyle = "rgba(40,18,8,.16)";
          for (let k = 0; k < 7; k++) {
            c.beginPath();
            c.moveTo(px, y * 128 + 10 + k * 17);
            c.bezierCurveTo(px + 140, y * 128 + k * 17 + rnd() * 26, px + 280, y * 128 + k * 17 - rnd() * 8, px + 418, y * 128 + 10 + k * 17);
            c.stroke();
          }
        }
      }
    });
    wood.wrapS = wood.wrapT = THREE.RepeatWrapping;
    wood.repeat.set(3, 3);
    const floor = mesh(new THREE.PlaneGeometry(12, 12), new THREE.MeshStandardMaterial({ map: wood, roughness: 0.42, envMapIntensity: 0.5 }), 0, 0, 0, false);
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    const rug = mesh(new THREE.CylinderGeometry(3.1, 3.1, 0.02, 72), mat("#f3efe4", 0.95), 0, 0.01, 0.1, false);
    scene.add(rug);

    // 벽: 룰렛의 노란색
    const yellow = (wallMat = mat(YELLOW, 0.85, { emissive: "#ffb400" }));
    const wall = (w, h, x, y, z, ry = 0) => {
      const m = mesh(new THREE.BoxGeometry(w, h, 0.14), yellow, x, y, z, false);
      m.rotation.y = ry;
      scene.add(m);
    };
    wall(10, 0.62, 0, 0.31, -4.4);
    wall(10, 0.5, 0, 3.75, -4.4);
    wall(1, 4, -4.5, 2, -4.4);
    wall(1, 4, 4.5, 2, -4.4);
    wall(10, 4, -5, 2, 0.6, Math.PI / 2);
    wall(10, 4, 5, 2, 0.6, Math.PI / 2);
    const ceiling = mesh(new THREE.PlaneGeometry(12, 12), (roofMat = mat("#fbf7ea", 0.95, { emissive: "#fff6df" })), 0, 4, 0, false);
    ceiling.rotation.x = Math.PI / 2;
    scene.add(ceiling);

    // 창틀
    const frame = mat(INK, 0.4);
    [-4, -2, 0, 2, 4].forEach((x) => scene.add(mesh(new THREE.BoxGeometry(0.09, 2.94, 0.16), frame, x, 2.06, -4.36)));
    [0.62, 3.5].forEach((y) => scene.add(mesh(new THREE.BoxGeometry(8.1, 0.1, 0.24), frame, 0, y, -4.34)));

    // 액자 (왼쪽 벽), 책장 (오른쪽 벽)
    const art = paint(512, 640, (c, w, h) => {
      c.fillStyle = "#fffdf5";
      c.fillRect(0, 0, w, h);
      const wedge = ["#12a37c", "#3f7cf4", "#e07a4f", "#ffd200", "#15141a", "#ff8fa3"];
      wedge.forEach((col, i) => {
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(w / 2, h / 2 - 20);
        c.arc(w / 2, h / 2 - 20, 190, rad(i * 60 - 90), rad(i * 60 - 30));
        c.fill();
      });
      c.fillStyle = "#fffdf5";
      c.beginPath();
      c.arc(w / 2, h / 2 - 20, 52, 0, 7);
      c.fill();
    });
    const pic = mesh(new THREE.BoxGeometry(1.3, 1.62, 0.06), [frame, frame, frame, frame, new THREE.MeshStandardMaterial({ map: art, roughness: 0.8 }), frame], -4.88, 2.15, -1.7);
    pic.rotation.y = Math.PI / 2;
    scene.add(pic);

    const shelf = new THREE.Group();
    [1.35, 2.0, 2.65].forEach((y, row) => {
      shelf.add(mesh(new THREE.BoxGeometry(2, 0.06, 0.34), frame, 0, y, 0));
      const rnd = seeded(31 + row * 7);
      for (let x = -0.9; x < 0.78; ) {
        const bw = 0.05 + rnd() * 0.06, bh = 0.3 + rnd() * 0.17;
        if (rnd() > 0.22) shelf.add(mesh(new THREE.BoxGeometry(bw, bh, 0.24), mat(["#ffffff", "#15141a", "#e07a4f", "#3f7cf4", "#12a37c"][Math.floor(rnd() * 5)], 0.8), x, y + 0.03 + bh / 2, 0));
        x += bw + 0.012;
      }
    });
    shelf.position.set(4.72, 0, -1.6);
    shelf.rotation.y = -Math.PI / 2;
    scene.add(shelf);

    // 화분
    const plant = new THREE.Group();
    plant.add(mesh(new THREE.CylinderGeometry(0.27, 0.2, 0.46, 28), mat("#ffffff", 0.5), 0, 0.23, 0));
    const leafShape = new THREE.Shape();
    leafShape.moveTo(0, 0);
    leafShape.bezierCurveTo(0.2, 0.2, 0.2, 0.62, 0, 0.92);
    leafShape.bezierCurveTo(-0.2, 0.62, -0.2, 0.2, 0, 0);
    const leafGeo = new THREE.ShapeGeometry(leafShape, 10);
    const lp = leafGeo.attributes.position;
    for (let i = 0; i < lp.count; i++) lp.setZ(i, -0.42 * lp.getY(i) ** 2 + Math.abs(lp.getX(i)) * 0.5);
    leafGeo.computeVertexNormals();
    for (let i = 0; i < 17; i++) {
      const leaf = mesh(leafGeo, mat(i % 3 ? "#2f8f4e" : "#57b066", 0.55, { side: THREE.DoubleSide }), 0, 0.42 + (i % 4) * 0.11, 0);
      leaf.rotation.set(0.42 + (i % 5) * 0.17, i * 2.4, 0, "YXZ");
      leaf.scale.setScalar(0.85 + (i % 3) * 0.2);
      plant.add(leaf);
    }
    plant.position.set(3.55, 0, -3.35);
    plant.scale.setScalar(1.15);
    scene.add(plant);
  }

  /* ---------------------------------------------------------- 원탁과 소품 */

  function buildTable() {
    const t = new THREE.Group();
    t.add(mesh(new THREE.CylinderGeometry(1.5, 1.46, 0.08, 96), mat("#fffdf6", 0.22, { envMapIntensity: 0.8 }), 0, 0.8, 0));
    ring = mesh(new THREE.TorusGeometry(1.5, 0.036, 14, 120), mat(YELLOW, 0.35, { emissive: YELLOW, emissiveIntensity: 0.25 }), 0, 0.8, 0);
    ring.rotation.x = Math.PI / 2;
    t.add(ring);
    t.add(mesh(new THREE.CylinderGeometry(0.34, 0.72, 0.76, 48), mat(INK, 0.45), 0, 0.38, 0));

    // 가운데 아이디어 구슬: 회의가 진행될수록 커진다
    t.add(mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.05, 40), mat(INK, 0.3), 0, 0.865, 0.34));
    orb = new THREE.Group();
    orb.add(mesh(new THREE.IcosahedronGeometry(1, 0), mat(YELLOW, 0.18, { emissive: YELLOW, emissiveIntensity: 0.5, flatShading: true })));
    const wire = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.28, 0)), new THREE.LineBasicMaterial({ color: INK }));
    orb.add(wire);
    orb.position.set(0, 0.99, 0.34);
    t.add(orb);

    // 종이와 연필, 컵
    Object.values(SEATS).forEach((s, i) => {
      const a = rad(s.angle), px = Math.sin(a) * 1.02, pz = -Math.cos(a) * 1.02;
      const paper = mesh(new THREE.BoxGeometry(0.34, 0.006, 0.44), mat("#ffffff", 0.9), px + Math.cos(a) * 0.42, 0.845, pz + Math.sin(a) * 0.42);
      paper.rotation.y = -a + 0.12;
      t.add(paper);
      const mug = new THREE.Group();
      mug.add(mesh(new THREE.CylinderGeometry(0.066, 0.058, 0.13, 24), mat(s.color, 0.35)));
      mug.add(mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.012, 24), mat("#4a2615", 0.3), 0, 0.062, 0, false));
      const ear = mesh(new THREE.TorusGeometry(0.038, 0.012, 8, 20), mat(s.color, 0.35), 0.074, 0, 0);
      mug.add(ear);
      mug.position.set(px - Math.cos(a) * 0.46, 0.907, pz - Math.sin(a) * 0.46);
      mug.rotation.y = i * 1.3;
      t.add(mug);

      // 명패
      const plate = paint(512, 160, (c, w, h) => {
        c.fillStyle = INK;
        c.fillRect(0, 0, w, h);
        c.fillStyle = s.color;
        c.fillRect(0, h - 18, w, 18);
        c.fillStyle = "#fff";
        c.font = `92px ${TITLE}`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(s.name, w / 2, h / 2 - 4);
      });
      const side = mat(INK, 0.4);
      const sign = mesh(new THREE.BoxGeometry(0.56, 0.175, 0.03), [side, side, side, side, new THREE.MeshBasicMaterial({ map: plate }), side], Math.sin(a) * 0.93, 0.925, -Math.cos(a) * 0.93 + 0.06);
      sign.rotation.set(-0.2, -a * 0.32, 0);
      t.add(sign);
    });

    // 의장의 의사봉
    const woodMat = mat("#7a3f1d", 0.35);
    t.add(mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.05, 36), woodMat, 0.62, 0.865, 0.86));
    gavel = new THREE.Group();
    const stick = mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.52, 14), woodMat, 0, 0, 0.26);
    stick.rotation.x = Math.PI / 2;
    gavel.add(stick);
    const head = mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.22, 24), woodMat);
    head.rotation.z = Math.PI / 2;
    gavel.add(head);
    [-0.075, 0.075].forEach((x) => {
      const band = mesh(new THREE.CylinderGeometry(0.074, 0.074, 0.022, 24), mat(YELLOW, 0.3), x, 0, 0);
      band.rotation.z = Math.PI / 2;
      gavel.add(band);
    });
    gavel.position.set(0.62, 0.965, 0.86);
    gavel.rotation.y = 0.5;
    t.add(gavel);

    t.position.set(0, 0, 0.2);
    scene.add(t);
  }

  /* ---------------------------------------------------------- 참석자 */

  function buildPerson(id) {
    const s = SEATS[id], a = rad(s.angle), g = new THREE.Group();
    const skin = mat(s.color, 0.38), dark = mat(INK, 0.35), white = mat("#ffffff", 0.45);

    // 의자
    const chair = new THREE.Group();
    chair.add(mesh(roundBox(0.92, 1.02, 0.16, 0.07), dark, 0, 1.02, -0.42));
    chair.add(mesh(roundBox(0.86, 0.14, 0.78, 0.06), dark, 0, 0.5, -0.05));
    chair.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.45, 14), dark, 0, 0.25, -0.05));
    chair.add(mesh(new THREE.CylinderGeometry(0.34, 0.38, 0.05, 28), dark, 0, 0.04, -0.05));
    g.add(chair);

    const body = mesh(new THREE.CapsuleGeometry(0.33, 0.34, 10, 32), skin, 0, 0.98, 0);
    body.scale.set(1, 1, 0.86);
    g.add(body);

    const head = new THREE.Group();
    head.position.set(0, 1.68, 0.02);
    g.add(head);
    let faceZ = 0.38;

    if (id === "gpt") {
      head.add(mesh(new THREE.SphereGeometry(0.4, 40, 32), skin));
      const stem = mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.17, 10), dark, 0, 0.46, 0);
      const bulb = mesh(new THREE.SphereGeometry(0.085, 24, 18), mat(YELLOW, 0.2, { emissive: YELLOW, emissiveIntensity: 0.4 }), 0, 0.6, 0);
      head.add(stem, bulb);
      g.userData.bulb = bulb;
      [-1, 1].forEach((k) => {
        const ear = mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.07, 24), white, k * 0.4, 0, 0);
        ear.rotation.z = Math.PI / 2;
        head.add(ear);
      });
    } else if (id === "gemini") {
      const h = mesh(new THREE.CapsuleGeometry(0.33, 0.24, 12, 36), skin);
      h.rotation.z = Math.PI / 2;
      head.add(h);
      [-1, 1].forEach((k) => {
        const fin = mesh(new THREE.ConeGeometry(0.1, 0.22, 24), white, k * 0.24, 0.36, 0);
        fin.rotation.z = -k * 0.28;
        head.add(fin);
      });
      faceZ = 0.31;
    } else {
      head.add(mesh(roundBox(0.8, 0.68, 0.64, 0.17), skin));
      const band = mesh(new THREE.TorusGeometry(0.43, 0.028, 12, 48, Math.PI), dark, 0, 0.02, 0);
      head.add(band);
      [-1, 1].forEach((k) => {
        const cup = mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.08, 28), dark, k * 0.43, 0, 0);
        cup.rotation.z = Math.PI / 2;
        head.add(cup);
      });
      const boom = mesh(new THREE.TorusGeometry(0.27, 0.013, 8, 24, 1.25), dark, -0.36, -0.03, 0.12);
      boom.rotation.set(Math.PI / 2, 0, 0.25);
      head.add(boom);
      const bowL = mesh(new THREE.ConeGeometry(0.075, 0.13, 18), white, -0.07, 1.27, 0.29);
      bowL.rotation.z = -Math.PI / 2;
      const bowR = bowL.clone();
      bowR.position.x = 0.07;
      bowR.rotation.z = Math.PI / 2;
      g.add(bowL, bowR, mesh(new THREE.SphereGeometry(0.033, 16, 12), dark, 0, 1.27, 0.31));
      faceZ = 0.3;
    }

    // 얼굴 화면
    const face = mesh(roundBox(id === "gemini" ? 0.66 : 0.56, 0.37, 0.1, 0.048), mat("#0e0d13", 0.12, { envMapIntensity: 1 }), 0, 0.01, faceZ, false);
    head.add(face);
    const glow = new THREE.MeshBasicMaterial({ color: s.eye, toneMapped: false });
    const eyes = [-1, 1].map((k) => {
      const e = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.052, 6, 16), glow);
      e.position.set(k * 0.125, 0.045, faceZ + 0.052);
      e.scale.z = 0.3;
      head.add(e);
      return e;
    });
    const mouth = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.085, 6, 16), glow);
    mouth.rotation.z = Math.PI / 2;
    mouth.position.set(0, -0.085, faceZ + 0.052);
    mouth.scale.z = 0.3;
    head.add(mouth);
    if (id === "gemini") {
      [-1, 1].forEach((k) => head.add(mesh(new THREE.TorusGeometry(0.1, 0.013, 10, 32), mat(YELLOW, 0.3), k * 0.125, 0.045, faceZ + 0.075, false)));
      head.add(mesh(new THREE.BoxGeometry(0.055, 0.014, 0.014), mat(YELLOW, 0.3), 0, 0.05, faceZ + 0.075, false));
    }

    // 팔
    const arms = [-1, 1].map((k) => {
      const arm = new THREE.Group();
      arm.position.set(k * 0.37, 1.16, 0.04);
      arm.add(mesh(new THREE.CapsuleGeometry(0.078, 0.34, 8, 18), skin, 0, -0.2, 0));
      arm.add(mesh(new THREE.SphereGeometry(0.105, 22, 18), white, 0, -0.47, 0));
      g.add(arm);
      return arm;
    });

    g.position.set(Math.sin(a) * 2.02, 0, 0.2 - Math.cos(a) * 2.02);
    g.rotation.y = -a * 0.78;
    scene.add(g);

    // 머리 위 조명
    const px = g.position.x * 0.86, pz = g.position.z * 0.86 + 0.25;
    const lampY = 3.56;
    scene.add(mesh(new THREE.CylinderGeometry(0.009, 0.009, 1, 6), dark, px, lampY + 0.58, pz, false));
    const shade = mesh(new THREE.CylinderGeometry(0.075, 0.27, 0.22, 36, 1, true), mat(INK, 0.4, { side: THREE.DoubleSide }), px, lampY, pz, false);
    const bulbMat = new THREE.MeshBasicMaterial({ color: "#fff2c4" });
    const lampBulb = new THREE.Mesh(new THREE.SphereGeometry(0.085, 18, 14), bulbMat);
    lampBulb.position.set(px, lampY - 0.07, pz);
    const spot = new THREE.SpotLight("#fff0c8", 0, 6, 0.46, 0.7, 1.4);
    spot.position.set(px, lampY - 0.1, pz + 0.35);
    spot.target.position.set(g.position.x, 1.1, g.position.z + 0.1);
    scene.add(shade, lampBulb, spot, spot.target);

    people[id] = { id, g, head, body, eyes, mouth, arms, spot, bulbMat, yaw: 0, pitch: 0, blink: 1 + Math.random() * 3, seed: s.angle * 0.13 + 9 };
  }

  /* ---------------------------------------------------------- 게시판 화면 */

  function buildBoard() {
    const c = document.createElement("canvas");
    c.width = 1680;
    c.height = 760;
    boardCtx = c.getContext("2d");
    boardTex = new THREE.CanvasTexture(c);
    boardTex.colorSpace = THREE.SRGBColorSpace;
    boardTex.anisotropy = 8;
    const side = mat(INK, 0.4);
    boardMesh = mesh(new THREE.BoxGeometry(2.76, 1.25, 0.08), [side, side, side, side, new THREE.MeshBasicMaterial({ map: boardTex, toneMapped: false }), side], 0, 2.76, -3.75);
    scene.add(boardMesh);
    [-0.9, 0.9].forEach((x) => scene.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.7, 8), side, x, 3.7, -3.78, false)));
    drawBoard({ agenda: "", phase: "", notes: [] });
  }

  // 되도록 띄어쓰기에서 줄을 바꾸고, 한 낱말이 너무 길 때만 글자에서 끊는다
  function wrap(c, text, width, max) {
    const lines = [];
    let line = "";
    const fits = (t) => c.measureText(t).width <= width;
    for (const word of String(text).split(/\s+/).filter(Boolean)) {
      if (fits(line ? `${line} ${word}` : word)) { line = line ? `${line} ${word}` : word; continue; }
      if (line) lines.push(line);
      line = "";
      for (const ch of word) {
        if (line && !fits(line + ch)) { lines.push(line); line = ""; }
        line += ch;
      }
    }
    if (line) lines.push(line);
    if (lines.length > max) {
      lines.length = max;
      while (lines[max - 1] && !fits(`${lines[max - 1]}…`)) lines[max - 1] = lines[max - 1].slice(0, -1);
      lines[max - 1] += "…";
    }
    return lines;
  }

  // 마지막 줄에 한두 낱말만 남지 않도록 폭을 좁혀 줄 길이를 고르게 맞춘다
  function balance(c, text, width, max) {
    const n = wrap(c, text, width, max).length;
    let w = width;
    while (n > 1 && w > width * 0.5 && wrap(c, text, w - 30, max + 1).length === n) w -= 30;
    return wrap(c, text, w, max);
  }

  function drawBoard(d) {
    const c = boardCtx, w = 1680, h = 760;
    if (d.conclusion) {
      c.fillStyle = YELLOW;
      c.fillRect(0, 0, w, h);
      c.fillStyle = INK;
      c.font = `700 44px ${BODY}`;
      c.textAlign = "center";
      c.textBaseline = "alphabetic";
      c.fillText("오늘의 결론", w / 2, 130);
      c.font = `104px ${TITLE}`;
      const lines = balance(c, d.conclusion, w - 200, 4);
      lines.forEach((l, i) => c.fillText(l, w / 2, 430 + (i - (lines.length - 1) / 2) * 128));
      boardTex.needsUpdate = true;
      state.dirty = true;
      return;
    }
    c.fillStyle = "#fffdf6";
    c.fillRect(0, 0, w, h);
    c.fillStyle = INK;
    c.fillRect(0, 0, w, 138);
    c.textBaseline = "middle";
    c.textAlign = "left";
    c.fillStyle = "#fff";
    c.font = `62px ${TITLE}`;
    c.fillText(wrap(c, d.agenda || "오늘은 무엇을 정할까요?", d.phase ? 1120 : 1560, 1)[0] || "", 48, 72);
    if (d.phase) {
      c.font = `700 40px ${BODY}`;
      c.textAlign = "right";
      c.fillStyle = YELLOW;
      c.fillText(d.phase, w - 48, 72);
    }
    const ids = Object.keys(SEATS), colW = (w - 96 - 48) / 3;
    ids.forEach((id, i) => {
      const x = 48 + i * (colW + 24), s = SEATS[id];
      c.fillStyle = s.color;
      c.fillRect(x, 164, colW, 10);
      c.textAlign = "left";
      c.fillStyle = INK;
      c.font = `46px ${TITLE}`;
      c.fillText(s.name, x, 212);
      const notes = (d.notes || []).filter((n) => n.who === id).slice(-3);
      if (!notes.length) {
        c.setLineDash([12, 10]);
        c.lineWidth = 4;
        c.strokeStyle = "#cfcabb";
        c.strokeRect(x + 4, 252, colW - 8, 144);
        c.setLineDash([]);
      }
      notes.forEach((n, k) => {
        const y = 250 + k * 164;
        c.fillStyle = "rgba(0,0,0,.14)";
        c.fillRect(x + 7, y + 8, colW - 8, 148);
        c.fillStyle = { gpt: "#c9f2e2", gemini: "#d3e2ff", claude: "#ffdcc9" }[id];
        c.fillRect(x, y, colW - 8, 148);
        c.fillStyle = INK;
        c.font = `700 41px ${BODY}`;
        const lines = wrap(c, n.text, colW - 56, 2);
        lines.forEach((l, j) => c.fillText(l, x + 24, y + 75 + (j - (lines.length - 1) / 2) * 55));
      });
    });
    boardTex.needsUpdate = true;
    state.dirty = true;
  }

  /* ---------------------------------------------------------- 색종이 */

  function buildConfetti() {
    const n = 220;
    confetti = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.075, 0.12), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), n);
    const cols = [YELLOW, "#12a37c", "#3f7cf4", "#e07a4f", "#ffffff"].map((x) => new THREE.Color(x));
    const rnd = seeded(5);
    confetti.userData.bits = Array.from({ length: n }, (_, i) => {
      confetti.setColorAt(i, cols[i % cols.length]);
      return { x: (rnd() - 0.5) * 6, y: 3.6 + rnd() * 2.6, z: -2.6 + rnd() * 4, v: 0.8 + rnd() * 0.8, r: rnd() * 9, s: 2 + rnd() * 5 };
    });
    confetti.visible = false;
    confetti.frustumCulled = false;
    scene.add(confetti);
  }

  /* ---------------------------------------------------------- 빛 */

  function setNight(night) {
    state.night = night;
    skyMat.map?.dispose();
    nearMat.map?.dispose();
    skyMat.map = skyTexture(night);
    nearMat.map = nearTexture(night);
    scene.background = new THREE.Color(night ? "#292541" : "#95727f");
    skyMat.needsUpdate = nearMat.needsUpdate = true;
    sun.color.set(night ? "#a9b8ff" : "#ffd9a0");
    sun.intensity = night ? 0.9 : 3.6;
    hemi.color.set(night ? "#7f86c8" : "#e4efff");
    hemi.groundColor.set(night ? "#4a2f2a" : "#c08a58");
    hemi.intensity = night ? 0.62 : 1.35;
    front.color.set(night ? "#ffd7a0" : "#fff4e2");
    front.intensity = night ? 0.75 : 1.15;
    wallMat.emissiveIntensity = night ? 0.1 : 0.42;
    roofMat.emissiveIntensity = night ? 0.12 : 0.6;
    renderer.toneMappingExposure = night ? 1.05 : 1;
    state.dirty = true;
  }

  function buildLight() {
    hemi = new THREE.HemisphereLight("#fff", "#aaa", 1);
    scene.add(hemi);
    sun = new THREE.DirectionalLight("#fff", 3);
    sun.position.set(-5.5, 6.2, -7.5);
    sun.target.position.set(0.3, 0.6, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 5, bottom: -5, near: 1, far: 22 });
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.025;
    sun.shadow.radius = 5;
    scene.add(sun, sun.target);
    front = new THREE.DirectionalLight("#fff", 1);
    front.position.set(2.2, 4, 6);
    scene.add(front);

    // 유리와 테이블에 비칠 작은 주변 환경
    const env = new THREE.Scene();
    const add = (color, w, h, x, y, z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      env.add(m);
    };
    env.background = new THREE.Color("#8d7a5c");
    add("#ffe7c2", 9, 5, 0, 1.5, -6);
    add("#ffffff", 5, 2.4, 0, 6, 1);
    add("#ffffff", 2.4, 4, 6, 2, 4);
    add("#6d4a30", 14, 14, 0, -5, 0);
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(env, 0.03).texture;
    pm.dispose();
  }

  /* ---------------------------------------------------------- 움직임 */

  const ease = (dt, k) => (opt.still ? 1 : 1 - Math.exp(-dt * k));
  const tmpC = new THREE.Color();

  function goal() {
    const aspect = camera.aspect;
    const wide = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(rad(24.5)) / aspect)), 35, 66);
    if (state.view === "board") {
      const f = THREE.MathUtils.radToDeg(2 * Math.atan(Math.max(0.74 / 2.2, 1.5 / 2.2 / aspect)));
      return { pos: V(0, 2.76, -1.5), look: V(0, 2.76, -3.75), fov: f };
    }
    const p = state.who && people[state.who];
    if (p) {
      const x = p.g.position.x;
      return { pos: V(x * 0.36, 1.98, 3.95), look: V(x * 0.56, 1.52, p.g.position.z * 0.75), fov: wide * 0.86 };
    }
    return { pos: V(0, 2.08, 4.45), look: V(0, 1.56, -0.8), fov: wide };
  }

  function tick(dt, t) {
    const still = opt.still;
    const speaker = state.who && people[state.who];

    Object.values(people).forEach((p) => {
      const me = p === speaker, talk = me && state.mode === "talk", think = me && state.mode === "think";
      const s = p.seed, wob = still ? 0 : 1;

      // 듣는 사람은 말하는 사람을, 말하는 사람은 의장을 본다
      let tx = 0, tz = 4.4;
      if (speaker && !me) { tx = speaker.g.position.x; tz = speaker.g.position.z; }
      let yaw = Math.atan2(tx - p.g.position.x, tz - p.g.position.z) - p.g.rotation.y;
      yaw = THREE.MathUtils.clamp(yaw, -0.85, 0.85);
      if (talk) yaw += Math.sin(t * 0.9 + s) * 0.24 * wob;
      let pitch = think ? -0.2 : Math.sin(t * 0.7 + s) * 0.025 * wob;
      if (talk) pitch += Math.sin(t * 5.1) * 0.05 * wob;
      else if (speaker && !me) pitch += Math.max(0, Math.sin(t * 1.15 + s * 3) - 0.72) * 0.75 * wob;
      p.yaw += (yaw - p.yaw) * ease(dt, 4.5);
      p.pitch += (pitch - p.pitch) * ease(dt, 7);
      p.head.rotation.set(p.pitch, p.yaw, think ? 0.13 : Math.sin(t * 0.5 + s) * 0.02 * wob);
      p.head.position.y = 1.68 + (talk ? Math.abs(Math.sin(t * 5.1)) * 0.022 : Math.sin(t * 1.5 + s) * 0.008) * wob;
      p.body.scale.y = 1 + Math.sin(t * 1.5 + s) * 0.008 * wob;

      // 눈 깜빡임과 입
      p.blink -= dt;
      const shut = !still && p.blink < 0.12;
      if (p.blink < 0) p.blink = 2 + Math.random() * 3.6;
      p.eyes.forEach((e, i) => {
        e.scale.y = shut ? 0.12 : 1;
        e.position.y = 0.045 + (think ? 0.045 : 0);
        e.position.x = (i ? 1 : -1) * 0.125 + (think ? 0.03 : 0);
      });
      const open = talk ? (still ? 2 : 1.1 + Math.abs(Math.sin(t * 11.3) + Math.sin(t * 7.1)) * 1.5) : 1;
      p.mouth.scale.x += (open - p.mouth.scale.x) * ease(dt, 26);
      p.mouth.scale.y += ((talk ? 0.8 : think ? 0.45 : 1) - p.mouth.scale.y) * ease(dt, 14);

      // 손짓
      p.arms.forEach((arm, i) => {
        const k = i ? 1 : -1;
        let rx = -1.12, rz = -k * 0.2;
        if (talk) {
          rx = -1.5 - Math.sin(t * (2.3 + i * 0.5) + i * 2 + s) * 0.42 * (still ? 0 : 1);
          rz = k * (0.28 + Math.sin(t * 1.7 + i) * 0.22 * wob);
        } else if (think && i) { rx = -2.35; rz = -0.55; }
        arm.rotation.x += (rx - arm.rotation.x) * ease(dt, 6);
        arm.rotation.z += (rz - arm.rotation.z) * ease(dt, 6);
      });

      p.spot.intensity += ((me ? 24 : state.night ? 9 : 2.5) - p.spot.intensity) * ease(dt, 5);
      p.bulbMat.color.lerp(tmpC.set(me ? "#ffffff" : "#ffd98a"), ease(dt, 5));
      if (p.g.userData.bulb) p.g.userData.bulb.material.emissiveIntensity = me ? 1.4 + Math.sin(t * 6) * 0.5 * wob : 0.35;
    });

    const tint = tmpC.set(speaker ? SEATS[state.who].color : YELLOW);
    ring.material.color.lerp(tint, ease(dt, 4));
    ring.material.emissive.copy(ring.material.color);
    ring.material.emissiveIntensity = speaker ? 0.75 : 0.25;
    const core = orb.children[0].material;
    core.color.copy(ring.material.color);
    core.emissive.copy(ring.material.color);
    const size = 0.065 + state.grow * 0.035;
    orb.scale.setScalar(orb.scale.x + (size - orb.scale.x) * ease(dt, 3));
    if (!still) {
      orb.rotation.y = t * 0.6;
      orb.children[1].rotation.x = t * 0.35;
      orb.position.y = 0.98 + size * 0.5 + Math.sin(t * 1.4) * 0.016;
    } else orb.position.y = 0.98 + size * 0.5;

    if (state.hit >= 0) {
      state.hit += dt;
      const k = state.hit;
      gavel.rotation.x = k < 0.8 && !still ? -Math.abs(Math.sin((k / 0.8) * Math.PI * 2)) * 0.62 : 0;
      if (k >= 0.8) state.hit = -1;
    }

    if (state.party >= 0) {
      state.party += dt;
      confetti.visible = state.party < 6 && !still;
      if (confetti.visible) {
        const o = tick.dummy || (tick.dummy = new THREE.Object3D());
        confetti.userData.bits.forEach((b, i) => {
          o.position.set(b.x + Math.sin(state.party * 2 + b.r) * 0.14, Math.max(0.03, b.y - state.party * b.v), b.z);
          const spin = o.position.y > 0.04 ? state.party * b.s : b.r;
          o.rotation.set(o.position.y > 0.04 ? spin : Math.PI / 2, b.r, spin * 0.6);
          o.updateMatrix();
          confetti.setMatrixAt(i, o.matrix);
        });
        confetti.instanceMatrix.needsUpdate = true;
      } else state.party = -1;
    }

    // 카메라
    const g = goal(), k = ease(dt, 2.6);
    if (!still && state.view === "room") {
      g.pos.x += eye.px * 0.32 + Math.sin(t * 0.23) * 0.05;
      g.pos.y += -eye.py * 0.14 + Math.sin(t * 0.31) * 0.02;
    }
    eye.pos.lerp(g.pos, k);
    eye.look.lerp(g.look, k);
    camera.fov += (g.fov - camera.fov) * k;
    camera.updateProjectionMatrix();
    camera.position.copy(eye.pos);
    camera.lookAt(eye.look);
  }

  const anchor = new THREE.Vector3();
  function anchorOf(id) {
    const p = people[id];
    if (!p) return null;
    anchor.set(0, id === "gpt" ? 0.72 : 0.5, 0);
    p.head.localToWorld(anchor).project(camera);
    return { x: (anchor.x * 0.5 + 0.5) * canvas.clientWidth, y: (-anchor.y * 0.5 + 0.5) * canvas.clientHeight };
  }

  function frame() {
    requestAnimationFrame(frame);
    if (document.hidden || !canvas.clientWidth) return;
    const dt = Math.min(clock.getDelta(), 0.08);
    if (opt.still && !state.dirty) return;
    tick(dt, opt.still ? 0 : clock.elapsedTime);
    state.dirty = false;
    renderer.render(scene, camera);
    opt.onFrame?.();
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const g = goal();
    camera.fov = g.fov;
    camera.updateProjectionMatrix();
    state.dirty = true;
  }

  function init(el, options = {}) {
    canvas = el;
    opt = options;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    } catch {
      return false;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(40, 1, 0.1, 120);
    clock = new THREE.Clock();
    buildLight();
    buildRoom();
    buildTable();
    Object.keys(SEATS).forEach(buildPerson);
    buildBoard();
    buildConfetti();
    setNight(Boolean(opt.night));
    const g = goal();
    eye.pos = g.pos.clone().add(opt.still ? V(0, 0, 0) : V(0, 0.9, 2.2));
    eye.look = g.look.clone();
    const watch = new ResizeObserver(resize);
    watch.observe(canvas);
    resize();

    canvas.addEventListener("pointermove", (e) => {
      const r = canvas.getBoundingClientRect();
      eye.px = ((e.clientX - r.left) / r.width) * 2 - 1;
      eye.py = ((e.clientY - r.top) / r.height) * 2 - 1;
    });
    canvas.addEventListener("pointerleave", () => { eye.px = eye.py = 0; });
    canvas.addEventListener("click", (e) => {
      const r = canvas.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
      const hitBoard = ray.intersectObject(boardMesh).length > 0;
      if (hitBoard || state.view === "board") opt.onBoardTap?.();
    });
    requestAnimationFrame(frame);
    return true;
  }

  const touch = (fn) => (...args) => { if (!scene) return; fn(...args); state.dirty = true; };

  return {
    init,
    anchorOf: (id) => (scene ? anchorOf(id) : null),
    speak: touch((who, mode = "talk") => { state.who = who; state.mode = mode; }),
    board: touch(drawBoard),
    view: touch((v) => { state.view = v; }),
    grow: touch((v) => { state.grow = Math.min(1, Math.max(0, v)); }),
    gavel: touch(() => { state.hit = 0; }),
    party: touch(() => { state.party = 0; }),
    night: touch(setNight),
    get viewing() { return state.view; },
  };
})();
