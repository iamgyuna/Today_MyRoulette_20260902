/* 회의 진행. 화면의 3D는 room.js의 Room이 맡는다.
   Claude는 페이지의 sample 기능으로 부른다. GPT와 Gemini는 사용자의 Vercel 커넥터(AI Gateway)로
   연결했을 때만 진짜가 말하고, 그 전에는 Claude가 대신 말하며 화면에 그렇게 표시한다. */
{
  const $ = (id) => document.getElementById(id);
  const KEY = "ai-meeting-3d";

  const TEAM = {
    gpt: {
      name: "GPT", voice: "glassy", model: "openai/gpt-6-sol", job: "아이디어 담당",
      style: "과감하고 재미있는 아이디어를 낸다. 쓰는 사람이 어떤 순간에 웃고 놀랄지를 장면으로 그려 보인다.",
    },
    gemini: {
      name: "Gemini", voice: "airy", model: "google/gemini-4-hydrogen", job: "검증 담당",
      style: "근거와 숫자를 따진다. 비용, 시간, 위험을 짚고, 약한 곳이 있으면 분명히 반대하며 고칠 방법을 함께 낸다.",
    },
    claude: {
      name: "Claude", voice: "buttery", model: "", job: "정리 담당",
      style: "두 사람의 말에서 맞는 부분을 골라 하나로 묶는다. 지금 정해야 할 것을 짚고, 고른 이유를 말한다.",
    },
  };
  const IDS = Object.keys(TEAM);
  const IDEAS = ["혼자 운영하는 유튜브 채널 첫 달 계획", "작은 카페의 겨울 신메뉴", "가족과 가는 1박 2일 여행", "동네 책모임 시작하기"];
  const FIRST = "‘오늘 뭐 하지?’ 룰렛 앱에 붙일 다음 기능";

  /* ------------------------------------------------------------ 상태 */

  const blank = () => ({ on: false, done: false, round: 0, rounds: 2, spoken: [], entries: [], minutes: null, checks: [], at: 0 });
  let S = { v: 1, agenda: FIRST, draft: "", depth: 2, voice: false, real: false, tab: "talk", m: blank(), past: [] };
  let run = null; // {ctl} — 지금 돌고 있는 회의. 바뀌면 옛 루프는 스스로 멈춘다
  let sample = null, sampleSoon = Promise.resolve(null), mcp = null, tts = null, saver = null, teamId = "";
  let asks = [];

  const h = (tag, props, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === "class") el.className = v;
      else if (k === "style") el.style.cssText = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
    }
    el.append(...kids.flat().filter((x) => x != null && x !== false));
    return el;
  };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* 저장이 막힌 브라우저 */ } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const day = (t) => new Date(t).toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
  const color = (id) => `--c:var(--${id})`;
  const phase = (r, all) => (all === 1 ? "의견과 결론" : r === 1 ? "아이디어 내기" : r === all ? "결론 모으기" : "따져 보기");

  let toastTimer = 0;
  const toast = (text) => {
    $("toast").textContent = text;
    $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2600);
  };

  /* ------------------------------------------------------------ AI 부르기 */

  const isReal = (id) => id === "claude" || (S.real && Boolean(mcp));
  const ERR = {
    not_granted: "이 페이지에서 Claude를 쓰도록 허용해야 회의를 할 수 있습니다. 페이지를 새로고침한 뒤 허용을 눌러 주세요.",
    sampling_disabled: "이 계정에서는 페이지 안에서 Claude를 쓸 수 없습니다.",
    rate_limited: "지금은 사용량이 많아 잠시 쉬어야 합니다. 조금 뒤에 다시 시도해 주세요.",
    session_expired: "로그인이 풀렸습니다. 다시 로그인한 뒤 이어서 할 수 있습니다.",
    refused: "이 내용에는 답할 수 없다고 합니다. 안건을 조금 바꿔 보세요.",
    unavailable: "이 화면에서는 Claude를 부를 수 없습니다. claude.ai에서 이 페이지를 열어 주세요.",
  };
  const explain = (e) => (e?.gate
    ? `${e.gate}를 부르지 못했습니다. ${/40[23]|credit/i.test(e.message) ? "Vercel의 카드나 크레딧을 확인해 주세요." : "잠시 뒤에 다시 시도해 주세요."}`
    : ERR[e?.code] || "답을 받는 중에 연결이 끊겼습니다. 다시 시도해 주세요.");

  async function askClaude(prompt, signal, onText) {
    sample ??= await sampleSoon;
    if (!sample) throw { code: "unavailable" };
    const { text } = await sample(prompt, { signal, cache: false, onText: ({ text: t }) => onText?.(t) });
    return text;
  }

  // Vercel 답의 모양이 조금 달라도 본문 글자를 찾아낸다
  function findText(v, depth = 0) {
    if (typeof v === "string") return v;
    if (!v || typeof v !== "object" || depth > 4) return "";
    for (const k of ["text", "reply", "content", "output", "message", "result"]) {
      const got = v[k] && findText(Array.isArray(v[k]) ? v[k][0] : v[k], depth + 1);
      if (got) return got;
    }
    return "";
  }

  async function askGateway(id, prompt, signal, maxOutputTokens = 4000) {
    try {
      if (!teamId) {
        const r = await mcp.callTool("Vercel", "list_teams", {}, { signal });
        const teams = r.payload?.result?.teams || r.payload?.teams || [];
        teamId = teams[0]?.id || "";
        if (!teamId) throw { message: "Vercel 팀을 찾지 못했습니다." };
      }
      const r = await mcp.callTool("Vercel", "generate_ai_gateway_text",
        { teamId, model: TEAM[id].model, messages: [{ role: "user", content: prompt }], maxOutputTokens }, { cache: false, signal });
      const text = findText(r.payload).trim();
      if (!text) throw { message: "빈 답이 왔습니다." };
      return text;
    } catch (e) {
      if (signal?.aborted || e?.code === "cancelled") throw { code: "cancelled" };
      throw { gate: TEAM[id].name, code: e?.code === "rate_limited" ? "" : e?.code, message: String(e?.message || "") };
    }
  }

  const ask = (id, prompt, signal, onText) => (id !== "claude" && isReal(id) ? askGateway(id, prompt, signal) : askClaude(prompt, signal, onText));

  /* ------------------------------------------------------------ 할 말 만들기 */

  function minutesSoFar() {
    const lines = S.m.entries.map((e) => {
      if (e.kind === "round") return `[${e.text}]`;
      if (e.kind === "me") return `의장${e.to ? `(${TEAM[e.to].name}에게)` : ""}: ${e.text}`;
      if (e.kind === "ai" && e.text) return `${TEAM[e.who].name}: ${e.head ? `${e.head}. ` : ""}${e.text}`;
      return "";
    }).filter(Boolean);
    return lines.join("\n\n") || "(아직 아무도 말하지 않았다. 당신이 첫 발언자다.)";
  }

  function prompt(id, { round, question }) {
    const me = TEAM[id], all = S.m.rounds;
    const others = IDS.filter((x) => x !== id).map((x) => `${TEAM[x].name}(${TEAM[x].job})`).join(", ");
    const last = S.m.entries.at(-1);
    const guide = question
      ? `의장이 방금 이렇게 물었다: "${question}"\n이 말에 바로, 구체적으로 답하라.`
      : {
        "의견과 결론": "당신 역할에서 가장 좋은 안 하나를 고르고 이유와 첫 할 일을 말하라.",
        "아이디어 내기": "당신 역할에서 새 의견을 내라. 앞사람과 같은 말은 하지 말라.",
        "따져 보기": "앞에서 나온 말 하나를 이름을 불러 콕 집고, 찬성하거나 반대하거나 고쳐라.",
        "결론 모으기": "하나로 정할 때다. 당신이 미는 최종안과 이유, 버릴 것을 분명히 말하라.",
      }[phase(round, all)];
    return [
      `당신은 기획 회의에서 '${me.name}' 자리에 앉은 ${me.job}이다. ${me.style}`,
      `함께 앉은 사람: ${others}, 그리고 의장(사용자).`,
      `\n안건: ${S.agenda}`,
      `\n지금까지 나온 말:\n${minutesSoFar()}`,
      `\n지금 할 일 (${question ? "의장 질문" : `${all}바퀴 중 ${round}바퀴째, ${phase(round, all)}`}):\n${guide}`,
      !question && last?.kind === "me" ? "의장이 방금 한 말에 먼저 답하고 이어 가라." : "",
      "\n쓰는 법:",
      "- 첫 줄은 반드시 '핵심: '으로 시작하고, 요점을 18자 안팎 한 줄로 쓴다.",
      "- 둘째 줄부터 회의에서 말하듯 한국어 존댓말로 3~5문장. 소리 내어 읽을 글이므로 목록, 표, 별표, 이모지는 쓰지 않는다.",
      "- 막연한 말 대신 구체적인 예, 숫자, 장면을 든다. 모르는 통계는 지어내지 않는다.",
      "- 남의 대사를 쓰지 않고, 자기 이름표도 붙이지 않는다. 어느 회사의 어떤 모델인지는 말하지 않는다.",
    ].filter(Boolean).join("\n");
  }

  function split(raw) {
    const t = raw.replace(/\*\*|__|^#+\s*/gm, "").trim();
    const m = /^핵심\s*[:：]\s*([^\n]*)(?:\n+([\s\S]*))?$/.exec(t);
    if (m) return { head: m[1].trim().replace(/[.。]$/, ""), text: (m[2] || "").trim() };
    return /^핵?심?\s*[:：]?$/.test(t) ? { head: "", text: "" } : { head: "", text: t };
  }

  /* ------------------------------------------------------------ 회의 진행 */

  const nextSpeaker = () => IDS.find((id) => !S.m.spoken.includes(id));

  async function turn(id, me, opts) {
    const e = { id: Date.now().toString(36), kind: "ai", who: id, head: "", text: "", ask: Boolean(opts.question), real: isReal(id) };
    const p = prompt(id, opts);
    S.m.entries.push(e);
    const paint = addEntry(e, true);
    me.live = { e, paint };
    Room.speak(id, "think");
    bubble(id, null);
    let talking = false;
    const show = (raw) => {
      if (run !== me) return;
      Object.assign(e, split(raw));
      if (!talking && (e.head || e.text)) { talking = true; Room.speak(id, "talk"); }
      if (talking) bubble(id, e.head || `${e.text.slice(0, 42)}…`);
      paint(true);
    };
    try {
      show(await ask(id, p, me.ctl.signal, show));
      if (run !== me) return false;
      if (!e.text && e.head) { e.text = e.head; e.head = ""; }
      me.live = null;
      if (opts.round) {
        S.m.spoken.push(id);
        Room.grow((S.m.round - 1 + S.m.spoken.length / 3) / S.m.rounds);
      }
      paint(false);
      drawBoard();
      controls();
      save();
      if (S.voice && tts) await tts.speak(`${e.head ? `${e.head}. ` : ""}${e.text}`.slice(0, 1900), { voice: TEAM[id].voice, language: "ko" }).catch(() => {});
      else await wait(1500);
      return run === me;
    } catch (err) {
      dropLive(me);
      if (run === me) fail(err, opts.question ? { id, question: opts.question } : null);
      return false;
    }
  }

  function dropLive(r) {
    if (!r?.live) return;
    S.m.entries = S.m.entries.filter((x) => x !== r.live.e);
    r.live.paint.remove();
    r.live = null;
  }

  async function go() {
    if (run) return;
    const me = (run = { ctl: new AbortController() });
    clearErrors();
    controls();
    let ok = true;
    while (ok && run === me) {
      if (asks.length) {
        const q = asks.shift();
        ok = await turn(q.id, me, { question: q.question });
        continue;
      }
      if (!S.m.on || S.m.done) break;
      if (!S.m.round || !nextSpeaker()) {
        if (S.m.round >= S.m.rounds) { ok = await writeMinutes(me); break; }
        S.m.round += 1;
        S.m.spoken = [];
        const e = { kind: "round", text: `${S.m.round}바퀴째 · ${phase(S.m.round, S.m.rounds)}` };
        S.m.entries.push(e);
        addEntry(e);
        drawBoard();
      }
      ok = await turn(nextSpeaker(), me, { round: S.m.round });
    }
    if (run !== me) return;
    run = null;
    rest();
    if (asks.length && ok) go();
  }

  function rest() {
    Room.speak(null);
    bubble(null);
    controls();
    save();
  }

  function stop() {
    const old = run;
    run = null;
    old?.ctl.abort();
    tts?.stop?.();
    dropLive(old); // 말하다 끊긴 발언은 지우고, 이어서 할 때 그 사람부터 다시 말한다
    rest();
  }

  async function writeMinutes(me) {
    Room.speak("claude", "think");
    bubble("claude", "회의록을 쓰고 있어요");
    controls(true);
    const p = [
      "당신은 기획 회의의 서기다. 아래 회의를 읽고 회의록을 만들어라. 회의에 없던 내용은 지어내지 말라. 모든 글은 한국어로 쓴다.",
      `안건: ${S.agenda}`,
      `회의 내용:\n${minutesSoFar()}`,
      "JSON 객체 하나만 답하라. 모양:",
      '{"conclusion":"무엇을 하기로 했는지 40자 안팎 한 문장","decisions":["정한 것"],"tasks":[{"what":"할 일","who":"의장 또는 사람이 맡을 역할","when":"언제까지(제안)"}],"points":[{"who":"GPT|Gemini|Claude","text":"핵심 주장 한 문장"}],"risks":["걱정거리나 의견이 갈린 점"],"next":["이어서 다루면 좋을 다음 안건"]}',
      "decisions 2~4개, tasks 3~5개(바로 할 수 있을 만큼 작게), points는 참석자마다 하나, risks 1~3개, next 2~3개.",
    ].join("\n\n");
    try {
      sample ??= await sampleSoon;
      if (!sample) throw { code: "unavailable" };
      const d = await sample.json(p, { signal: me.ctl.signal, cache: false });
      if (run !== me) return false;
      const list = (x) => (Array.isArray(x) ? x : []);
      S.m.minutes = {
        conclusion: String(d?.conclusion || "").trim() || "회의를 마쳤습니다",
        decisions: list(d?.decisions).map(String),
        tasks: list(d?.tasks).map((t) => ({ what: String(t?.what || ""), who: String(t?.who || ""), when: String(t?.when || "") })).filter((t) => t.what),
        points: list(d?.points).map((t) => ({ who: String(t?.who || ""), text: String(t?.text || "") })).filter((t) => t.text),
        risks: list(d?.risks).map(String),
        next: list(d?.next).map(String),
      };
      S.m.checks = [];
      S.m.done = true;
      S.m.cut = S.m.entries.length;
      Room.gavel();
      Room.party();
      Room.grow(1);
      drawBoard();
      renderMinutes();
      tab("minutes");
      save();
      if (S.voice && tts) await tts.speak(`오늘의 결론입니다. ${S.m.minutes.conclusion}`, { voice: TEAM.claude.voice, language: "ko" }).catch(() => {});
      return true;
    } catch (err) {
      if (run === me) fail(err, null, wrapUp);
      return false;
    }
  }

  function start(agenda) {
    S.agenda = agenda;
    S.m = { ...blank(), on: true, rounds: S.depth, at: Date.now() };
    asks = [];
    Room.view("room");
    Room.grow(0);
    Room.gavel();
    renderAll();
    tab("talk");
    save();
    go();
  }

  function archive() {
    if (S.m.entries.some((e) => e.kind === "ai")) {
      S.past.unshift({ agenda: S.agenda, m: S.m });
      S.past = S.past.slice(0, 12);
    }
    S.m = blank();
  }

  function chairSays(text, to) {
    const e = { kind: "me", text, to };
    S.m.entries.push(e);
    addEntry(e);
    Room.gavel();
    tab("talk");
    save();
    // 한 명을 지목했거나 더 말할 차례가 없으면 따로 답한다. 진행 중이면 다음 사람이 이어받는다
    const left = (S.m.rounds - S.m.round) * 3 + 3 - S.m.spoken.length - (run?.live ? 1 : 0);
    if (to || !run || S.m.done || left <= 0) asks.push({ id: to || "claude", question: text });
    if (!run) go();
    else if (to) toast(`지금 말이 끝나면 ${TEAM[to].name} 자리가 답합니다`);
  }

  /* ------------------------------------------------------------ 그리기 */

  const talkView = $("view-talk");
  const nearEnd = () => talkView.scrollHeight - talkView.scrollTop - talkView.clientHeight < 140;
  const toEnd = () => { talkView.scrollTop = talkView.scrollHeight; };

  function addEntry(e, live) {
    let el, paint = () => {};
    if (e.kind === "round") el = h("div", { class: "round" }, e.text);
    else if (e.kind === "me") el = h("div", { class: "me" }, h("small", {}, e.to ? `의장 → ${TEAM[e.to].name}` : "의장"), e.text);
    else {
      const body = h("div");
      el = h("article", { class: "turn", style: color(e.who) },
        h("b", { class: "name" }, TEAM[e.who].name),
        h("span", { class: "via" }, `${TEAM[e.who].job}${e.real ? "" : " · Claude가 대신 말함"}`), body);
      paint = (busy) => {
        const stick = nearEnd();
        body.replaceChildren(
          ...(e.head ? [h("h3", {}, e.head)] : []),
          ...(e.text ? e.text.split(/\n+/).map((t) => h("p", {}, t)) : busy && !e.head ? [h("p", { class: "note" }, "생각하고 있습니다")] : []));
        if (stick) toEnd();
      };
    }
    const stick = nearEnd() || live || e.kind === "me";
    $("log").append(el);
    paint(live);
    if (stick) toEnd();
    paint.remove = () => el.remove();
    return paint;
  }

  function fail(err, question, again = go) {
    if (err?.code === "cancelled") return;
    if (question && err?.code !== "refused") asks.unshift(question);
    const box = h("div", { class: "err", role: "alert" }, h("p", {}, explain(err)),
      h("div", { class: "row" },
        h("button", { class: "btn", type: "button", onclick: () => again() }, "다시 시도"),
        err?.gate && h("button", { class: "btn", type: "button", onclick: () => { setReal(false); again(); } }, "Claude 대역으로 계속")));
    $("log").append(box);
    toEnd();
  }
  const clearErrors = () => document.querySelectorAll(".err").forEach((x) => x.remove());

  let bubbleWho = null;
  function bubble(id, text) {
    const b = $("bubble");
    bubbleWho = id;
    b.hidden = !id;
    if (!id) return;
    if (text == null) b.replaceChildren(h("i"), h("i"), h("i"));
    else if (b.textContent !== text) b.textContent = text;
    place();
  }
  function place() {
    if (!bubbleWho) return;
    const b = $("bubble"), a = Room.anchorOf(bubbleWho), st = $("stage");
    b.style.visibility = Room.viewing === "board" ? "hidden" : "visible";
    if (!a) { b.style.transform = "translate(16px,16px)"; return; }
    const w = b.offsetWidth, hh = b.offsetHeight;
    const x = Math.max(8, Math.min(st.clientWidth - w - 8, a.x - w / 2));
    const y = Math.max(8, a.y - hh - 14);
    b.style.transform = `translate(${x}px,${y}px)`;
    b.style.setProperty("--tail", `${Math.max(20, Math.min(w - 20, a.x - x))}px`);
  }

  function drawBoard() {
    const m = S.m;
    Room.board({
      agenda: m.on ? S.agenda : "",
      phase: m.on && m.round ? `${m.round}/${m.rounds} ${phase(m.round, m.rounds)}` : "",
      notes: m.entries.filter((e) => e.kind === "ai" && !e.ask && e !== run?.live?.e).map((e) => ({ who: e.who, text: e.head || e.text })),
      conclusion: m.done && m.minutes ? m.minutes.conclusion : "",
    });
  }

  function controls(writing) {
    const m = S.m, busy = Boolean(run);
    $("lobby").hidden = m.on;
    $("log").hidden = !m.on;
    $("say").hidden = !m.on || S.tab !== "talk";
    $("fresh").hidden = !m.on;
    $("pause").hidden = !m.on || (m.done && !busy);
    $("pause").textContent = busy ? "잠깐 멈춤" : "이어서 하기";
    $("pause").classList.toggle("go", !busy);
    $("wrap").hidden = !m.on || writing || !m.entries.some((e) => e.kind === "ai") || (m.done && m.entries.length <= m.cut);
    $("wrap").textContent = m.done ? "회의록 고쳐 쓰기" : "회의록 쓰기";
    $("start").disabled = busy;
  }

  function tab(name) {
    S.tab = name;
    ["talk", "minutes", "past"].forEach((t) => {
      $(`view-${t}`).hidden = t !== name;
      $(`tab-${t}`).setAttribute("aria-selected", String(t === name));
    });
    if (name === "past") renderPast();
    controls();
    if (name === "talk" && S.m.on) toEnd();
  }

  function asMarkdown(agenda, m) {
    const d = m.minutes, bullets = (x) => x.map((t) => `- ${t}`).join("\n") || "- 없음";
    return [
      `# ${agenda}`, `${day(m.at)} 회의`, `## 결론\n${d.conclusion}`, `## 정한 것\n${bullets(d.decisions)}`,
      `## 할 일\n${d.tasks.map((t, i) => `- [${m.checks[i] ? "x" : " "}] ${t.what} (${[t.who, t.when].filter(Boolean).join(", ")})`).join("\n")}`,
      `## 나온 의견\n${bullets(d.points.map((p) => `${p.who}: ${p.text}`))}`, `## 걱정거리\n${bullets(d.risks)}`, `## 다음 안건\n${bullets(d.next)}`,
      `## 회의 전체\n${m.entries.map((e) => (e.kind === "round" ? `### ${e.text}` : e.kind === "me" ? `**의장**: ${e.text}` : `**${TEAM[e.who].name}**${e.real ? "" : " (Claude 대역)"}: ${e.head ? `${e.head}. ` : ""}${e.text}`)).join("\n\n")}`,
    ].join("\n\n");
  }

  function renderMinutes(agenda = S.agenda, m = S.m) {
    const v = $("view-minutes"), d = m.minutes;
    if (!d) {
      v.replaceChildren(h("div", { class: "empty" }, h("b", {}, "아직 회의록이 없습니다"), "회의가 끝나면 결론과 할 일이 여기에 정리됩니다."));
      return;
    }
    const block = (title, node) => h("section", {}, h("h3", {}, title), node);
    v.replaceChildren(h("div", { id: "minutes" },
      h("div", { class: "top" }, h("p", {}, agenda), h("h2", {}, d.conclusion)),
      d.tasks.length && block("할 일", h("ul", { class: "tasks" }, d.tasks.map((t, i) => h("li", {}, h("label", {},
        h("input", { type: "checkbox", id: `task-${i}`, checked: Boolean(m.checks[i]), onchange: (e) => { m.checks[i] = e.target.checked; save(); } }),
        h("div", {}, h("span", {}, t.what), h("small", {}, [t.who, t.when].filter(Boolean).join(" · ")))))))),
      d.decisions.length && block("정한 것", h("ul", {}, d.decisions.map((t) => h("li", {}, t)))),
      d.points.length && block("나온 의견", h("ul", {}, d.points.map((p) => {
        const id = IDS.find((x) => TEAM[x].name === p.who);
        return h("li", {}, h("span", { class: "who", style: id ? color(id) : "--c:var(--ink)" }, `${p.who} `), p.text);
      }))),
      d.risks.length && block("걱정거리", h("ul", {}, d.risks.map((t) => h("li", {}, t)))),
      d.next.length && block("이어서 회의하기", h("div", { class: "next" }, d.next.map((t) => h("button", { type: "button", onclick: () => { stop(); archive(); start(t); } }, t)))),
      h("div", { class: "row" },
        h("button", { class: "btn", type: "button", onclick: async () => {
          try { await navigator.clipboard.writeText(asMarkdown(agenda, m)); toast("회의록을 복사했습니다"); } catch { toast("복사하지 못했습니다. 글을 직접 선택해 주세요"); }
        } }, "회의록 복사"),
        saver && h("button", { class: "btn", type: "button", onclick: async () => {
          try { await saver.save({ filename: "meeting-minutes.md", data: asMarkdown(agenda, m) }); } catch { toast("저장하지 않았습니다"); }
        } }, "파일로 저장"))));
    v.scrollTop = 0;
  }

  function renderPast() {
    const v = $("view-past");
    if (!S.past.length) {
      v.replaceChildren(h("div", { class: "empty" }, h("b", {}, "지난 회의가 없습니다"), "새 회의를 열면 이전 회의가 여기에 남습니다. 이 브라우저에만 저장됩니다."));
      return;
    }
    v.replaceChildren(...S.past.map((p, i) => h("button", { class: "open", type: "button", onclick: () => {
      // 지금 회의와 자리를 바꾼다
      stop();
      const [old] = S.past.splice(i, 1);
      archive();
      S.agenda = old.agenda;
      S.m = old.m;
      asks = [];
      renderAll();
      tab(S.m.minutes ? "minutes" : "talk");
      save();
    } }, h("b", {}, p.agenda), h("small", {}, `${day(p.m.at)} · ${p.m.minutes ? p.m.minutes.conclusion : "회의록 없이 끝남"}`))),
    h("p", { class: "note" }, "최근 12개까지, 이 브라우저에만 저장됩니다."));
  }

  function renderNote() {
    const n = $("who-note");
    if (!window.claude) n.replaceChildren("이 파일은 claude.ai에 올린 페이지로 열어야 회의가 됩니다.");
    else if (S.real && mcp) n.replaceChildren("GPT, Gemini, Claude가 모두 직접 말합니다.");
    else n.replaceChildren("GPT와 Gemini 자리는 지금 Claude가 대신 말합니다. ", mcp ? h("button", { class: "link", type: "button", onclick: openConnect }, "진짜 모델 부르기") : "");
    $("real").hidden = !mcp;
    $("real").setAttribute("aria-pressed", String(S.real && Boolean(mcp)));
    $("voice").hidden = !tts;
    $("voice").setAttribute("aria-pressed", String(S.voice));
    $("voice").textContent = S.voice ? "목소리 켜짐" : "목소리";
  }

  function renderAll() {
    $("agenda").value = S.m.on ? "" : S.agenda;
    $("chair").value = S.draft;
    $(`depth-${S.depth}`).checked = true;
    $("log").replaceChildren();
    S.m.entries.forEach((e) => addEntry(e));
    renderMinutes();
    renderNote();
    drawBoard();
    Room.grow(S.m.done ? 1 : S.m.round ? (S.m.round - 1 + S.m.spoken.length / 3) / S.m.rounds : 0);
    controls();
  }

  /* ------------------------------------------------------------ 진짜 모델 연결 */

  function setReal(on) {
    S.real = on;
    $("unplug").hidden = !on;
    renderNote();
    save();
  }
  function openConnect() {
    $("cstate").textContent = S.real ? "지금 연결되어 있습니다." : "";
    $("cstate").className = "";
    $("unplug").hidden = !S.real;
    $("connect").showModal();
  }
  async function tryConnect() {
    const out = $("cstate");
    $("try").disabled = true;
    out.className = "";
    out.textContent = "GPT와 Gemini에게 인사를 건네는 중입니다";
    try {
      const hi = "연결 확인입니다. '네'라고만 답하세요.";
      await Promise.all(["gpt", "gemini"].map((id) => askGateway(id, hi, undefined, 600)));
      setReal(true);
      out.textContent = "연결됐습니다. 이제 진짜 GPT와 Gemini가 말합니다.";
    } catch (e) {
      out.className = "bad";
      const url = /https:\/\/vercel\.com\/[^\s"'<>]+/.exec(e?.message || "")?.[0].replace(/[.,)]+$/, "");
      if (url) out.replaceChildren("아직 카드가 등록되지 않았습니다. ", h("a", { href: url, target: "_blank", rel: "noopener" }, "Vercel에서 카드 등록하기"));
      else if (["not_granted", "approval_required", "consent_required", "cancelled"].includes(e?.code)) out.textContent = "Vercel 커넥터 사용을 허용해야 연결할 수 있습니다.";
      else if (["server_not_connected", "server_not_found", "needs_reauth"].includes(e?.code)) out.textContent = "claude.ai 설정의 커넥터에서 Vercel을 먼저 연결해 주세요.";
      else out.textContent = `연결하지 못했습니다. ${e?.message || ""}`;
    }
    $("try").disabled = false;
  }

  /* ------------------------------------------------------------ 버튼 */

  $("lobby").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const a = $("agenda").value.trim();
    if (!a) { $("agenda").focus(); toast("안건을 한 줄 적어 주세요"); return; }
    start(a);
  });
  $("agenda").addEventListener("input", (ev) => { S.agenda = ev.target.value; save(); });
  $("chips").append(...IDEAS.map((t) => h("button", { type: "button", onclick: () => { $("agenda").value = S.agenda = t; save(); } }, t)));
  document.querySelectorAll("[name=depth]").forEach((r) => r.addEventListener("change", () => { S.depth = Number(r.value); save(); }));
  $("chair").addEventListener("input", (ev) => { S.draft = ev.target.value; save(); });
  $("say").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const text = $("chair").value.trim();
    if (!text) { $("chair").focus(); return; }
    $("chair").value = S.draft = "";
    chairSays(text, document.querySelector("[name=to]:checked").value);
  });
  $("pause").addEventListener("click", () => { if (run) { stop(); toast("멈췄습니다. 이어서 하기를 누르면 계속합니다"); } else go(); });
  $("wrap").addEventListener("click", wrapUp);
  async function wrapUp() {
    stop();
    clearErrors();
    const me = (run = { ctl: new AbortController() });
    await writeMinutes(me);
    if (run === me) { run = null; rest(); }
    if (asks.length && S.m.done) go();
  }
  $("look").addEventListener("click", flip);
  function flip() {
    const board = Room.viewing !== "board";
    Room.view(board ? "board" : "room");
    $("look").textContent = board ? "자리로 돌아가기" : "칠판 보기";
    place();
  }
  $("fresh").addEventListener("click", () => $("confirm").showModal());
  $("confirm-no").addEventListener("click", () => $("confirm").close());
  $("confirm-yes").addEventListener("click", () => {
    $("confirm").close();
    stop();
    archive();
    asks = [];
    S.agenda = "";
    renderAll();
    tab("talk");
    save();
    $("agenda").focus();
  });
  ["talk", "minutes", "past"].forEach((t) => $(`tab-${t}`).addEventListener("click", () => tab(t)));
  $("voice").addEventListener("click", () => {
    S.voice = !S.voice;
    if (!S.voice) tts?.stop?.();
    renderNote();
    save();
    toast(S.voice ? "이제 소리 내어 말합니다" : "목소리를 껐습니다");
  });
  $("real").addEventListener("click", openConnect);
  $("try").addEventListener("click", tryConnect);
  $("unplug").addEventListener("click", () => { setReal(false); $("cstate").className = ""; $("cstate").textContent = "Claude가 두 자리를 다시 맡습니다."; });
  $("connect-close").addEventListener("click", () => $("connect").close());

  /* ------------------------------------------------------------ 시작 */

  const dark = matchMedia("(prefers-color-scheme: dark)");
  const isNight = () => (document.documentElement.dataset.theme || (dark.matches ? "dark" : "light")) === "dark";
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  async function boot(hot) {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(KEY)); } catch { /* 없음 */ }
    if (hot?.v === 1) kept = hot;
    if (kept?.v === 1) S = { ...S, ...kept, m: { ...blank(), ...kept.m } };
    S.m.entries = S.m.entries.filter((e) => e.kind !== "ai" || e.text);

    // 캔버스에 쓰는 글꼴은 미리 불러야 한다
    const words = `GPTGeminiClaude오늘은무엇을정할까요?결론${S.agenda}`;
    await Promise.race([Promise.all([document.fonts.load('40px "Black Han Sans"', words), document.fonts.load('700 40px "Noto Sans KR"', words)]).catch(() => {}), wait(2500)]);
    if (!window.THREE || !Room.init($("scene"), { night: isNight(), still, onFrame: place, onBoardTap: flip })) {
      $("flat").hidden = false;
      $("scene").hidden = true;
      $("look").hidden = true;
    }
    document.fonts.addEventListener?.("loadingdone", drawBoard);
    let night = isNight();
    const theme = () => { if (isNight() !== night) { night = !night; Room.night(night); } };
    dark.addEventListener("change", theme);
    const themeWatch = new MutationObserver(theme);
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    renderAll();
    tab(S.tab);
    const use = (name) => window.claude?.use?.(name).catch(() => null) ?? Promise.resolve(null);
    sampleSoon = use("sample");
    use("tts").then((x) => { tts = x; renderNote(); });
    use("mcp").then((x) => { mcp = x; renderNote(); });
    use("downloads").then((x) => { saver = x; if (S.m.minutes) renderMinutes(); });
  }

  window.claude?.hot?.snapshot?.(() => S);
  if (window.claude?.hot?.ready) window.claude.hot.ready(boot);
  else boot(window.claude?.hot?.data);
}
