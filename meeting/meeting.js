(() => {
  "use strict";

  /* ======================================================================
     설정값
     ====================================================================== */

  const STORE = {
    settings: "ai-meeting-room:settings",
    keys: "ai-meeting-room:keys",
    meeting: "ai-meeting-room:meeting",
  };

  const PROVIDERS = {
    openai: { label: "OpenAI · GPT", hint: "sk-...", keyUrl: "https://platform.openai.com/api-keys", color: "var(--member-gpt)" },
    google: { label: "Google · Gemini", hint: "AIza...", keyUrl: "https://aistudio.google.com/app/apikey", color: "var(--member-gemini)" },
    anthropic: { label: "Anthropic · Claude", hint: "sk-ant-...", keyUrl: "https://console.anthropic.com/settings/keys", color: "var(--member-claude)" },
  };

  // 기본 모델명은 'API 키 설정 › 연결 확인' 때 각 회사의 실제 모델 목록으로 다시 맞춘다.
  const DEFAULT_MEMBERS = [
    {
      id: "gpt",
      name: "GPT",
      badge: "GPT",
      provider: "openai",
      color: "var(--member-gpt)",
      model: "gpt-6-astra",
      role: "아이디어 메이커",
      persona: "과감하고 다양한 아이디어를 쏟아냅니다. 사용자 경험·재미·차별점을 중시하고 '이렇게 하면 어떨까?'를 자주 던집니다.",
      enabled: true,
    },
    {
      id: "gemini",
      name: "Gemini",
      badge: "Gem",
      provider: "google",
      color: "var(--member-gemini)",
      model: "gemini-3.7-flash",
      role: "리서처 · 현실 검토",
      persona: "시장·트렌드·데이터 관점에서 근거를 대고 실행 가능성, 비용, 일정, 리스크를 꼼꼼히 따집니다. 막연한 아이디어를 숫자와 조건으로 바꿉니다.",
      enabled: true,
    },
    {
      id: "claude",
      name: "Claude",
      badge: "Cla",
      provider: "anthropic",
      color: "var(--member-claude)",
      model: "claude-sonnet-5-6",
      role: "진행자 · 구조화",
      persona: "논의를 정리하고 쟁점을 구조화합니다. 서로 다른 의견에서 공통점을 찾아 합의안을 만들고, 다음에 무엇을 결정해야 하는지 짚어줍니다.",
      enabled: true,
    },
  ];

  const LENGTHS = {
    short: { guide: "3~4문장 이내로 핵심만 말합니다.", tokens: 900 },
    normal: { guide: "6~10문장 정도. 글머리표를 쓴다면 3~5개.", tokens: 1800 },
    long: { guide: "필요한 만큼 자세히, 다만 450단어를 넘지 않습니다.", tokens: 3200 },
  };

  /* ======================================================================
     DOM
     ====================================================================== */

  const $ = (selector) => document.querySelector(selector);
  const els = {
    agenda: $("#agenda"),
    context: $("#context"),
    rounds: $("#rounds"),
    length: $("#length"),
    autoRun: $("#auto-run"),
    autoMinutes: $("#auto-minutes"),
    memberList: $("#member-list"),
    memberTemplate: $("#member-template"),
    secretary: $("#secretary"),
    stageSeats: $("#stage-seats"),
    stagePhase: $("#stage-phase"),
    start: $("#start-button"),
    next: $("#next-button"),
    pause: $("#pause-button"),
    minutes: $("#minutes-button"),
    export: $("#export-button"),
    reset: $("#reset-button"),
    status: $("#room-status"),
    transcript: $("#transcript"),
    transcriptEmpty: $("#transcript-empty"),
    chairForm: $("#chair-form"),
    chairInput: $("#chair-input"),
    askButtons: $("#ask-buttons"),
    openSettings: $("#open-settings"),
    settingsDialog: $("#settings-dialog"),
    settingsForm: $("#settings-form"),
    settingsClose: $("#settings-close"),
    providerFields: $("#provider-fields"),
    rememberKeys: $("#remember-keys"),
    clearKeys: $("#clear-keys"),
  };

  /* ======================================================================
     상태
     ====================================================================== */

  const readJSON = (key, fallback) => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  };
  const writeJSON = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* 저장 공간이 없거나 막혀 있으면 조용히 넘어간다 */
    }
  };

  const savedSettings = readJSON(STORE.settings, {});
  const savedKeys = readJSON(STORE.keys, null);

  const settings = {
    order: Array.isArray(savedSettings.order) ? savedSettings.order : DEFAULT_MEMBERS.map((m) => m.id),
    secretaryId: savedSettings.secretaryId || "claude",
    rounds: Number(savedSettings.rounds) || 3,
    length: LENGTHS[savedSettings.length] ? savedSettings.length : "normal",
    autoRun: savedSettings.autoRun ?? true,
    autoMinutes: savedSettings.autoMinutes ?? true,
    agenda: savedSettings.agenda || "",
    context: savedSettings.context || "",
  };

  const members = DEFAULT_MEMBERS.map((base) => {
    const saved = (savedSettings.members || []).find((m) => m.id === base.id) || {};
    return {
      ...base,
      model: saved.model || base.model,
      role: saved.role ?? base.role,
      persona: saved.persona ?? base.persona,
      enabled: saved.enabled ?? base.enabled,
    };
  });
  // 저장된 순서에 없는 참석자는 뒤에 붙인다.
  members.forEach((m) => { if (!settings.order.includes(m.id)) settings.order.push(m.id); });
  settings.order = settings.order.filter((id) => members.some((m) => m.id === id));

  const keys = { openai: "", google: "", anthropic: "", ...(savedKeys || {}) };
  const modelLists = { openai: [], google: [], anthropic: [] };
  const connection = { openai: "", google: "", anthropic: "" }; // "", "ok", "error"

  const freshMeeting = () => ({
    started: false,
    round: 0,
    spoken: [],
    minutesDone: false,
    startedAt: null,
    entries: [],
  });

  let meeting = { ...freshMeeting(), ...readJSON(STORE.meeting, {}) };
  meeting.entries = (meeting.entries || []).map((entry) =>
    entry.status === "streaming" ? { ...entry, status: "aborted" } : entry,
  );

  const runtime = {
    busy: false,
    autoRunning: false,
    stepRequested: false,
    askQueue: [],
    controller: null,
    speakingId: null,
  };

  const nodes = new Map(); // entry.id → DOM
  const openMembers = new Set(); // 역할·모델 편집 칸을 펼친 참석자
  let entrySeq = Date.now();
  const newId = () => `e${(entrySeq++).toString(36)}`;

  /* ======================================================================
     유틸
     ====================================================================== */

  const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const memberById = (id) => members.find((m) => m.id === id);
  const orderedMembers = () => settings.order.map(memberById).filter(Boolean);
  const hasKey = (member) => Boolean(keys[member.provider]);
  const activeMembers = () => orderedMembers().filter((m) => m.enabled && hasKey(m));
  const escapeHTML = (text) =>
    String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

  const setStatus = (text, isError = false) => {
    els.status.textContent = text;
    els.status.classList.toggle("is-error", isError);
  };

  const pad = (n) => String(n).padStart(2, "0");
  const formatDate = (date) =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;

  let saveTimer = 0;
  const saveAll = () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      writeJSON(STORE.settings, {
        ...settings,
        members: members.map(({ id, model, role, persona, enabled }) => ({ id, model, role, persona, enabled })),
      });
      writeJSON(STORE.meeting, {
        ...meeting,
        entries: meeting.entries.filter((e) => e.kind !== "error"),
      });
    }, 250);
  };

  /* ======================================================================
     아주 작은 마크다운 렌더러 (텍스트를 먼저 이스케이프한 뒤 꾸민다)
     ====================================================================== */

  function inlineMarkdown(text) {
    const codes = [];
    let html = escapeHTML(text).replace(/`([^`]+)`/g, (_, code) => {
      codes.push(code);
      return `\u0000${codes.length - 1}\u0000`;
    });
    html = html
      .replace(/\*\*([^*]+?)\*\*/g, "<strong>$1</strong>")
      .replace(/__([^_]+?)__/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/~~([^~]+?)~~/g, "<del>$1</del>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return html.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
  }

  function renderList(items) {
    let html = "";
    const stack = [];
    for (const item of items) {
      while (stack.length && item.indent < stack[stack.length - 1].indent) {
        html += `</li></${stack.pop().tag}>`;
      }
      if (!stack.length || item.indent > stack[stack.length - 1].indent) {
        const tag = item.ordered ? "ol" : "ul";
        stack.push({ indent: item.indent, tag });
        html += `<${tag}><li>`;
      } else {
        html += "</li><li>";
      }
      html += inlineMarkdown(item.text);
    }
    while (stack.length) html += `</li></${stack.pop().tag}>`;
    return html;
  }

  function renderMarkdown(source) {
    const lines = String(source || "").replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    const splitRow = (row) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) { i += 1; continue; }

      if (/^\s*```/.test(line)) {
        const code = [];
        i += 1;
        while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
        i += 1;
        out.push(`<pre><code>${escapeHTML(code.join("\n"))}</code></pre>`);
        continue;
      }

      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading) {
        const level = Math.min(heading[1].length + 1, 5);
        out.push(`<h${level}>${inlineMarkdown(heading[2].replace(/\s*#+\s*$/, ""))}</h${level}>`);
        i += 1;
        continue;
      }

      if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) { out.push("<hr />"); i += 1; continue; }

      if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        const head = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(splitRow(lines[i++]));
        out.push(
          `<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${inlineMarkdown(c)}</th>`).join("")}</tr></thead><tbody>${rows
            .map((r) => `<tr>${head.map((_, ci) => `<td>${inlineMarkdown(r[ci] || "")}</td>`).join("")}</tr>`)
            .join("")}</tbody></table></div>`,
        );
        continue;
      }

      if (/^\s*>/.test(line)) {
        const quote = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ""));
        out.push(`<blockquote>${renderMarkdown(quote.join("\n"))}</blockquote>`);
        continue;
      }

      const listPattern = /^(\s*)([-*+•]|\d+[.)])\s+(.*)$/;
      if (listPattern.test(line)) {
        const items = [];
        while (i < lines.length) {
          const match = listPattern.exec(lines[i]);
          if (match) {
            items.push({ indent: match[1].replace(/\t/g, "  ").length, ordered: /\d/.test(match[2]), text: match[3] });
            i += 1;
          } else if (items.length && lines[i].trim() && /^\s{2,}/.test(lines[i])) {
            items[items.length - 1].text += ` ${lines[i].trim()}`;
            i += 1;
          } else {
            break;
          }
        }
        out.push(renderList(items));
        continue;
      }

      const paragraph = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,6})\s/.test(lines[i]) &&
        !/^\s*```/.test(lines[i]) &&
        !/^\s*>/.test(lines[i]) &&
        !listPattern.test(lines[i]) &&
        !/^\s*\|/.test(lines[i])
      ) {
        paragraph.push(inlineMarkdown(lines[i]));
        i += 1;
      }
      if (paragraph.length) out.push(`<p>${paragraph.join("<br />")}</p>`);
      else { out.push(`<p>${inlineMarkdown(line)}</p>`); i += 1; }
    }
    return out.join("");
  }

  /* ======================================================================
     AI API (브라우저에서 각 회사 API로 직접 스트리밍)
     ====================================================================== */

  async function* readSSE(response) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let data = [];
    let event = null;
    const flush = function* () {
      if (data.length) yield { event, data: data.join("\n") };
      data = [];
      event = null;
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        let line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (line === "") { yield* flush(); continue; }
        if (line.startsWith(":")) continue;
        if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        else if (line.startsWith("event:")) event = line.slice(6).trim();
      }
    }
    if (buffer.startsWith("data:")) data.push(buffer.slice(5).replace(/^ /, ""));
    yield* flush();
  }

  const parseJSON = (text) => {
    try { return JSON.parse(text); } catch { return null; }
  };

  async function apiError(response, label) {
    const body = parseJSON(await response.text().catch(() => "")) || {};
    const message = body.error?.message || body.message || response.statusText || "알 수 없는 오류";
    const hints = {
      400: "요청 형식이나 모델 설정을 확인하세요.",
      401: "API 키가 올바른지 확인하세요.",
      403: "이 키로 해당 모델을 쓸 권한이 있는지 확인하세요.",
      404: "모델 이름을 확인하세요. 'API 키 설정 › 연결 확인'을 누르면 쓸 수 있는 모델로 맞춰집니다.",
      429: "요청 한도나 잔액을 넘었습니다. 잠시 후 다시 시도하세요.",
      529: "서버가 붐빕니다. 잠시 후 다시 시도하세요.",
    };
    const hint = hints[response.status] || (response.status >= 500 ? "서버 오류입니다. 잠시 후 다시 시도하세요." : "");
    const error = new Error(`${label} ${response.status} · ${message}${hint ? `\n→ ${hint}` : ""}`);
    error.status = response.status;
    return error;
  }

  async function request(url, options, label) {
    try {
      return await fetch(url, options);
    } catch (error) {
      if (error.name === "AbortError") throw error;
      throw new Error(`${label}에 연결하지 못했습니다. 인터넷 연결을 확인하세요. (브라우저 확장 프로그램이 요청을 막는 경우도 있습니다)`);
    }
  }

  const API = {
    async openai({ key, model, system, prompt, signal, onDelta }) {
      const response = await request(
        "https://api.openai.com/v1/responses",
        {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({ model, instructions: system, input: prompt, stream: true, store: false }),
        },
        "OpenAI",
      );
      if (!response.ok) throw await apiError(response, "OpenAI");
      for await (const { event, data } of readSSE(response)) {
        if (data === "[DONE]") break;
        const json = parseJSON(data);
        if (!json) continue;
        const type = json.type || event;
        if (type === "response.output_text.delta" && json.delta) onDelta(json.delta);
        else if (type === "response.refusal.delta" && json.delta) onDelta(json.delta);
        else if (type === "response.failed" || type === "error") {
          throw new Error(`OpenAI · ${json.response?.error?.message || json.error?.message || json.message || "응답 생성에 실패했습니다."}`);
        }
      }
    },

    async google({ key, model, system, prompt, signal, onDelta }) {
      const id = model.replace(/^models\//, "");
      const response = await request(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(id)}:streamGenerateContent?alt=sse`,
        {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: prompt }] }],
          }),
        },
        "Gemini",
      );
      if (!response.ok) throw await apiError(response, "Gemini");
      for await (const { data } of readSSE(response)) {
        const json = parseJSON(data);
        if (!json) continue;
        if (json.error) throw new Error(`Gemini · ${json.error.message || "응답 생성에 실패했습니다."}`);
        if (json.promptFeedback?.blockReason) throw new Error(`Gemini가 응답을 막았습니다 (${json.promptFeedback.blockReason}).`);
        const parts = json.candidates?.[0]?.content?.parts || [];
        for (const part of parts) if (part.text && !part.thought) onDelta(part.text);
      }
    },

    async anthropic({ key, model, system, prompt, signal, onDelta, maxTokens }) {
      const response = await request(
        "https://api.anthropic.com/v1/messages",
        {
          method: "POST",
          signal,
          headers: {
            "content-type": "application/json",
            "x-api-key": key,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true",
          },
          body: JSON.stringify({
            model,
            max_tokens: maxTokens,
            system,
            messages: [{ role: "user", content: prompt }],
            stream: true,
          }),
        },
        "Claude",
      );
      if (!response.ok) throw await apiError(response, "Claude");
      for await (const { data } of readSSE(response)) {
        const json = parseJSON(data);
        if (!json) continue;
        if (json.type === "content_block_delta" && json.delta?.type === "text_delta") onDelta(json.delta.text);
        else if (json.type === "error") throw new Error(`Claude · ${json.error?.message || "응답 생성에 실패했습니다."}`);
      }
    },
  };

  const MODEL_LIST = {
    async openai(key) {
      const response = await request("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` } }, "OpenAI");
      if (!response.ok) throw await apiError(response, "OpenAI");
      const json = await response.json();
      return (json.data || [])
        .filter((m) => /^(gpt|o\d|chatgpt)/.test(m.id))
        .filter((m) => !/(audio|realtime|tts|transcribe|image|embedding|search|moderation|whisper|dall|instruct|codex|computer)/.test(m.id))
        .sort((a, b) => (b.created || 0) - (a.created || 0))
        .map((m) => m.id);
    },
    async google(key) {
      const response = await request(
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
        { headers: { "x-goog-api-key": key } },
        "Gemini",
      );
      if (!response.ok) throw await apiError(response, "Gemini");
      const json = await response.json();
      return (json.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map((m) => m.name.replace(/^models\//, ""))
        .filter((id) => !/(embedding|aqa|imagen|image|tts|veo|live|audio|robotics|computer-use|learnlm)/.test(id));
    },
    async anthropic(key) {
      const response = await request(
        "https://api.anthropic.com/v1/models?limit=100",
        {
          headers: {
            "x-api-key": key,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true",
          },
        },
        "Claude",
      );
      if (!response.ok) throw await apiError(response, "Claude");
      const json = await response.json();
      return (json.data || []).map((m) => m.id);
    },
  };

  const versionOf = (id) => {
    const match = /(\d+(?:\.\d+)?)/.exec(id);
    return match ? Number(match[1]) : 0;
  };

  // 현재 모델이 목록에 없을 때 고를 기본값
  function pickModel(provider, ids, current) {
    if (!ids.length || ids.includes(current)) return current;
    let candidates = [];
    if (provider === "openai") {
      candidates = ids.filter((id) => /^gpt-\d/.test(id) && !/(mini|nano|chat|oss|\d{4}-\d{2}-\d{2})/.test(id));
    } else if (provider === "google") {
      candidates = ids
        .filter((id) => /^gemini-\d/.test(id) && /flash/.test(id) && !/(lite|exp|thinking|8b|\d{3,})/.test(id))
        .sort((a, b) => versionOf(b) - versionOf(a) || a.length - b.length);
    } else if (provider === "anthropic") {
      candidates = ids.filter((id) => /sonnet/.test(id));
    }
    return candidates[0] || ids[0];
  }

  /* ======================================================================
     프롬프트
     ====================================================================== */

  function phaseOf(round, total) {
    if (total <= 1) {
      return { name: "의견 제시", guide: "안건에 대한 당신의 핵심 제안과 이유, 예상되는 리스크를 한 번에 정리해 말하세요." };
    }
    if (round === 1) {
      return { name: "아이디어 발산", guide: "당신의 역할 관점에서 핵심 아이디어나 제안을 2~3개 내놓으세요. 앞 발언자와 겹치지 않는 관점을 우선합니다." };
    }
    if (round >= total) {
      return {
        name: "수렴 · 결론",
        guide: "지금까지의 논의를 바탕으로 당신이 지지하는 최종안 하나와 이유, 실행 우선순위(1~3단계), 남은 리스크를 정리하세요. 새 아이디어보다 결론에 집중합니다.",
      };
    }
    return {
      name: "검토 · 토론",
      guide: "다른 참석자의 구체적인 발언을 이름으로 짚어 동의·반박·보완하세요. 약점을 지적하고 더 나은 대안이나 구체적인 실행 방법을 제시합니다.",
    };
  }

  const agendaText = () => els.agenda.value.trim() || "(안건 미정 — 의장의 발언을 참고하세요)";
  const contextText = () => els.context.value.trim() || "(따로 주어지지 않음)";

  function transcriptText() {
    const lines = [];
    for (const entry of meeting.entries) {
      if (entry.kind === "phase") lines.push(`[${entry.text}]`);
      else if (entry.kind === "chair") {
        const target = entry.targetId ? ` → ${memberById(entry.targetId)?.name}에게 질문` : "";
        lines.push(`의장${target}: ${entry.text}`);
      } else if (entry.kind === "ai" && entry.text.trim()) {
        lines.push(`${entry.name} (${entry.role}): ${entry.text.trim()}${entry.status === "aborted" ? " …(발언 중단)" : ""}`);
      }
    }
    return lines.join("\n\n") || "(아직 발언이 없습니다. 당신이 첫 발언자입니다.)";
  }

  function systemPrompt(member) {
    const others = activeMembers()
      .filter((m) => m.id !== member.id)
      .map((m) => `${m.name}(${m.role})`)
      .join(", ");
    return [
      `당신은 'AI 기획 회의실'에 참석한 ${member.name}입니다.`,
      `당신의 역할: ${member.role || "참석자"}. ${member.persona || ""}`.trim(),
      `함께하는 참석자: ${others || "없음"}, 그리고 회의를 주재하는 의장(사용자).`,
      "",
      "회의 규칙:",
      "- 한국어로, 실제 회의에서 말하듯 자연스럽고 명확하게 말합니다.",
      "- 당신의 역할과 관점을 분명히 지키고, 무조건 동의하지 말고 필요하면 정중하게 반대합니다.",
      "- 다른 참석자를 언급할 때는 이름으로 부르고, 이미 나온 내용을 되풀이하지 않습니다.",
      "- 당신 자신의 발언만 합니다. 다른 참석자나 의장의 대사를 지어내지 않습니다.",
      "- 발언 맨 앞에 'Claude:' 같은 이름표를 붙이지 않습니다.",
      `- 분량: ${LENGTHS[settings.length].guide}`,
      "- 형식: 필요할 때만 짧은 글머리표와 **굵게**를 씁니다. 제목(#)은 쓰지 않습니다.",
    ].join("\n");
  }

  function turnPrompt(member, { round, ask }) {
    const lastOwn = meeting.entries.map((e) => e.kind === "ai" && e.memberId === member.id).lastIndexOf(true);
    const lastChair = meeting.entries.map((e) => e.kind === "chair").lastIndexOf(true);
    const parts = [
      `## 안건\n${agendaText()}`,
      `## 배경 · 목표 · 제약\n${contextText()}`,
      `## 지금까지의 회의 내용\n${transcriptText()}`,
    ];
    if (ask) {
      parts.push(
        `## 지금 할 일\n의장이 당신(${member.name})을 지목해서 질문했습니다:\n"${ask}"\n라운드 진행과 상관없이 이 질문에 직접, 집중해서 답하세요.`,
      );
    } else {
      const phase = phaseOf(round, settings.rounds);
      const chairNote = lastChair > lastOwn ? "\n의장이 최근에 발언했습니다. 의장의 말에 먼저 반응한 뒤 이어가세요." : "";
      parts.push(
        `## 지금 할 일\n현재 ${round}라운드(전체 ${settings.rounds}라운드) · ${phase.name}\n${phase.guide}${chairNote}\n\n이제 ${member.name}의 차례입니다. 발언하세요.`,
      );
    }
    return parts.join("\n\n");
  }

  function minutesPrompts(secretary) {
    const attendees = activeMembers()
      .map((m) => `${m.name}(${m.role}, ${m.model})`)
      .concat("의장(사용자)")
      .join(", ");
    const system = [
      `당신은 'AI 기획 회의실'의 서기 ${secretary.name}입니다.`,
      "참석자들의 발언을 공정하게 정리하고, 회의에 없던 내용은 지어내지 않습니다.",
      "한국어 마크다운으로, 바로 공유할 수 있는 깔끔한 회의록을 씁니다.",
    ].join("\n");
    const prompt = [
      `## 안건\n${agendaText()}`,
      `## 배경 · 목표 · 제약\n${contextText()}`,
      `## 참석자\n${attendees}`,
      `## 회의 내용\n${transcriptText()}`,
      [
        "## 작성할 회의록",
        "아래 제목(##)을 그대로 쓰고, 다른 말머리 없이 회의록만 출력하세요.",
        "## 한 줄 결론",
        "## 핵심 논의",
        "(참석자 이름과 함께 핵심 주장 3~6개를 글머리표로)",
        "## 결정 사항",
        "## 액션 아이템",
        "| 할 일 | 담당 | 우선순위 | 기한 제안 |",
        "(담당은 의장 또는 사람이 맡을 역할로 적습니다. AI 참석자에게 맡기지 않습니다.)",
        "## 의견이 갈린 부분 · 리스크",
        "## 다음 회의 안건",
      ].join("\n"),
    ].join("\n\n");
    return { system, prompt };
  }

  /* ======================================================================
     회의 진행
     ====================================================================== */

  function nextStep() {
    if (!meeting.started) return null;
    const active = activeMembers();
    if (!active.length) return null;
    if (meeting.round === 0) return { kind: "turn", round: 1, memberId: active[0].id, newRound: true };
    const pending = active.find((m) => !meeting.spoken.includes(m.id));
    if (pending) return { kind: "turn", round: meeting.round, memberId: pending.id };
    if (meeting.round < settings.rounds) return { kind: "turn", round: meeting.round + 1, memberId: active[0].id, newRound: true };
    if (settings.autoMinutes && !meeting.minutesDone) return { kind: "minutes" };
    return null;
  }

  function addEntry(entry) {
    const full = { id: newId(), ts: Date.now(), ...entry };
    meeting.entries.push(full);
    renderEntry(full);
    saveAll();
    return full;
  }

  function removeErrors() {
    meeting.entries = meeting.entries.filter((entry) => {
      if (entry.kind !== "error") return true;
      nodes.get(entry.id)?.remove();
      nodes.delete(entry.id);
      return false;
    });
  }

  async function generate(member, entry, { system, prompt, maxTokens }) {
    runtime.controller = new AbortController();
    runtime.speakingId = member.id;
    renderSpeaking();
    updateControls();
    try {
      await API[member.provider]({
        key: keys[member.provider],
        model: member.model.trim(),
        system,
        prompt,
        maxTokens,
        signal: runtime.controller.signal,
        onDelta: (delta) => {
          entry.text += delta;
          scheduleEntryUpdate(entry);
        },
      });
      if (!entry.text.trim()) throw new Error(`${member.name}이(가) 빈 응답을 보냈습니다. 모델 설정을 확인하세요.`);
      entry.status = "done";
      return "done";
    } catch (error) {
      if (error.name === "AbortError") {
        entry.status = "aborted";
        return "aborted";
      }
      entry.status = "failed";
      throw error;
    } finally {
      runtime.controller = null;
      runtime.speakingId = null;
      updateEntryNode(entry);
      renderSpeaking();
      saveAll();
    }
  }

  async function runTurn(step) {
    const current = meeting;
    const member = memberById(step.memberId);
    if (step.newRound) {
      meeting.round = step.round;
      meeting.spoken = [];
      addEntry({ kind: "phase", round: step.round, text: `${step.round}라운드 · ${phaseOf(step.round, settings.rounds).name}` });
    }
    const ask = step.ask || "";
    const entry = addEntry({
      kind: "ai",
      memberId: member.id,
      name: member.name,
      role: member.role,
      model: member.model,
      round: meeting.round,
      ask: Boolean(ask),
      text: "",
      status: "streaming",
    });
    setStatus(ask ? `${member.name}이(가) 의장의 질문에 답하는 중…` : `${member.name} 발언 중… (${meeting.round}라운드)`);
    renderStageInfo();

    try {
      const result = await generate(member, entry, {
        system: systemPrompt(member),
        prompt: turnPrompt(member, { round: meeting.round, ask }),
        maxTokens: LENGTHS[settings.length].tokens,
      });
      if (meeting !== current) return false;
      if (!entry.text.trim()) dropEntry(entry);
      if (!ask && !meeting.spoken.includes(member.id)) meeting.spoken.push(member.id);
      setStatus(result === "aborted" ? `${member.name}의 발언을 끊었습니다.` : `${member.name} 발언 완료.`);
      return true;
    } catch (error) {
      if (meeting !== current) return false;
      dropEntry(entry);
      showError(error, step);
      return false;
    }
  }

  async function runMinutes() {
    const current = meeting;
    const secretary = memberById(settings.secretaryId);
    const writer = secretary && secretary.enabled && hasKey(secretary) ? secretary : activeMembers()[0];
    if (!writer) {
      setStatus("회의록을 쓸 참석자가 없습니다. API 키를 확인하세요.", true);
      return false;
    }
    const entry = addEntry({ kind: "minutes", memberId: writer.id, name: writer.name, model: writer.model, text: "", status: "streaming" });
    setStatus(`서기 ${writer.name}이(가) 회의록을 쓰는 중…`);
    renderStageInfo("회의록 작성 중");
    try {
      const { system, prompt } = minutesPrompts(writer);
      const result = await generate(writer, entry, { system, prompt, maxTokens: 4000 });
      if (meeting !== current) return false;
      if (!entry.text.trim()) dropEntry(entry);
      meeting.minutesDone = result === "done" || meeting.minutesDone;
      setStatus(result === "aborted" ? "회의록 작성을 멈췄습니다." : "회의록이 완성되었습니다. 복사하거나 .md로 저장하세요.");
      return true;
    } catch (error) {
      if (meeting !== current) return false;
      dropEntry(entry);
      showError(error, { kind: "minutes" });
      return false;
    }
  }

  function dropEntry(entry) {
    meeting.entries = meeting.entries.filter((e) => e !== entry);
    nodes.get(entry.id)?.remove();
    nodes.delete(entry.id);
    saveAll();
  }

  function showError(error, step) {
    const entry = addEntry({ kind: "error", text: error.message || String(error), step });
    setStatus("오류로 회의를 멈췄습니다. 메시지를 확인하고 다시 시도하세요.", true);
    return entry;
  }

  async function pump() {
    if (runtime.busy) return;
    runtime.busy = true;
    updateControls();
    try {
      for (;;) {
        let step = null;
        if (runtime.askQueue.length) {
          const ask = runtime.askQueue.shift();
          if (!memberById(ask.memberId)) continue;
          step = { kind: "turn", memberId: ask.memberId, ask: ask.text };
        } else if (runtime.autoRunning || runtime.stepRequested) {
          runtime.stepRequested = false;
          step = nextStep();
          if (!step) {
            runtime.autoRunning = false;
            if (meeting.started) setStatus(meeting.minutesDone ? "회의가 끝났습니다. 회의록을 확인하세요." : "모든 라운드가 끝났습니다. 회의록 작성을 눌러 정리하세요.");
            break;
          }
        } else {
          break;
        }

        removeErrors();
        const ok = step.kind === "minutes" ? await runMinutes() : await runTurn(step);
        updateControls();
        if (!ok) {
          runtime.autoRunning = false;
          runtime.askQueue = [];
          break;
        }
        if (runtime.autoRunning || runtime.askQueue.length) await wait(450);
      }
    } finally {
      runtime.busy = false;
      renderStageInfo();
      updateControls();
      saveAll();
    }
  }

  function startMeeting() {
    if (!els.agenda.value.trim()) {
      setStatus("안건을 먼저 적어주세요.", true);
      els.agenda.focus();
      return;
    }
    if (!activeMembers().length) {
      setStatus("API 키가 있는 참석자가 없습니다. 먼저 키를 넣어주세요.", true);
      openSettings();
      return;
    }
    const missing = orderedMembers().filter((m) => m.enabled && !hasKey(m));
    meeting.started = true;
    meeting.round = 0;
    meeting.spoken = [];
    meeting.minutesDone = false;
    meeting.startedAt = meeting.startedAt || Date.now();
    if (missing.length) setStatus(`${missing.map((m) => m.name).join(", ")}은(는) API 키가 없어 이번 회의에 빠집니다.`);
    runtime.autoRunning = settings.autoRun;
    runtime.stepRequested = !settings.autoRun;
    pump();
  }

  function resetMeeting() {
    if (meeting.entries.length && !window.confirm("지금 회의 내용을 지우고 새 회의를 시작할까요?\n(안건과 참석자 설정은 그대로 둡니다)")) return;
    runtime.autoRunning = false;
    runtime.stepRequested = false;
    runtime.askQueue = [];
    runtime.controller?.abort();
    meeting = freshMeeting();
    nodes.forEach((node) => node.remove());
    nodes.clear();
    els.transcriptEmpty.hidden = false;
    setStatus("새 회의를 준비했습니다. 안건을 확인하고 회의 시작을 누르세요.");
    renderStageInfo();
    updateControls();
    saveAll();
  }

  function chairSpeak(targetId = null) {
    const text = els.chairInput.value.trim();
    if (!text) {
      setStatus(targetId ? "질문을 먼저 입력하세요." : "의장 발언을 먼저 입력하세요.", true);
      els.chairInput.focus();
      return;
    }
    const target = targetId ? memberById(targetId) : null;
    if (target && !(target.enabled && hasKey(target))) {
      setStatus(`${target.name}은(는) 지금 참석하지 않았습니다. API 키와 참석 스위치를 확인하세요.`, true);
      return;
    }
    els.chairInput.value = "";
    addEntry({ kind: "chair", text, targetId });
    flashChairSeat();
    if (target) {
      runtime.askQueue.push({ memberId: target.id, text });
      if (runtime.busy) setStatus(`지금 발언이 끝나면 ${target.name}이(가) 답합니다.`);
      pump();
    } else if (!runtime.autoRunning) {
      setStatus(meeting.started && nextStep() ? "의장 발언을 기록했습니다. 다음 발언을 누르면 참석자가 이어서 반응합니다." : "의장 발언을 기록했습니다.");
    } else {
      setStatus("의장 발언을 기록했습니다. 다음 발언자가 먼저 반응합니다.");
    }
  }

  /* ======================================================================
     렌더링
     ====================================================================== */

  const pendingUpdates = new Set();
  let updateFrame = 0;
  function scheduleEntryUpdate(entry) {
    pendingUpdates.add(entry);
    if (updateFrame) return;
    updateFrame = window.requestAnimationFrame(() => {
      updateFrame = 0;
      pendingUpdates.forEach(updateEntryNode);
      pendingUpdates.clear();
    });
  }

  const isNearBottom = () => els.transcript.scrollHeight - els.transcript.scrollTop - els.transcript.clientHeight < 120;
  const scrollToBottom = () => { els.transcript.scrollTop = els.transcript.scrollHeight; };

  function memberColor(id) {
    return memberById(id)?.color || "var(--roulette-black)";
  }

  function renderEntry(entry) {
    els.transcriptEmpty.hidden = true;
    const stick = isNearBottom();
    let node;

    if (entry.kind === "phase") {
      node = document.createElement("div");
      node.className = "phase-divider";
      node.innerHTML = `<span>${escapeHTML(entry.text)}</span>`;
    } else if (entry.kind === "chair") {
      node = document.createElement("article");
      node.className = "bubble bubble--chair";
      const target = entry.targetId ? memberById(entry.targetId) : null;
      if (target) node.style.setProperty("--member-color", target.color);
      node.innerHTML = `
        <span class="bubble__avatar" style="background: var(--member-chair)">나</span>
        <div class="bubble__body">
          <div class="bubble__meta">
            <span class="bubble__name">의장</span>
            ${target ? `<span class="bubble__target">→ ${escapeHTML(target.name)}에게 질문</span>` : ""}
          </div>
          <div class="bubble__text md">${renderMarkdown(entry.text)}</div>
        </div>`;
    } else if (entry.kind === "ai") {
      const member = memberById(entry.memberId);
      node = document.createElement("article");
      node.className = "bubble";
      node.style.setProperty("--member-color", memberColor(entry.memberId));
      node.innerHTML = `
        <span class="bubble__avatar">${escapeHTML(member?.badge || entry.name.slice(0, 3))}</span>
        <div class="bubble__body">
          <div class="bubble__meta">
            <span class="bubble__name">${escapeHTML(entry.name)}</span>
            <span class="bubble__role">${escapeHTML(entry.ask ? "의장 질문에 답변" : entry.role)}</span>
            <span class="bubble__model">${escapeHTML(entry.model)}</span>
          </div>
          <div class="bubble__text md"></div>
        </div>`;
    } else if (entry.kind === "minutes") {
      node = document.createElement("section");
      node.className = "minutes";
      node.style.setProperty("--member-color", memberColor(entry.memberId));
      node.innerHTML = `
        <div class="minutes__head">
          <div>
            <h3 class="minutes__title">회의록</h3>
            <span class="minutes__by">서기 ${escapeHTML(entry.name)} · ${escapeHTML(entry.model)}</span>
          </div>
          <div class="minutes__tools">
            <button class="action-button action-button--quiet action-button--small" type="button" data-action="copy">복사</button>
            <button class="action-button action-button--quiet action-button--small" type="button" data-action="download">.md 저장</button>
          </div>
        </div>
        <div class="md minutes__body"></div>`;
      node.querySelector('[data-action="copy"]').addEventListener("click", (event) => copyText(entry.text, event.currentTarget));
      node.querySelector('[data-action="download"]').addEventListener("click", () => downloadMarkdown());
    } else if (entry.kind === "error") {
      node = document.createElement("article");
      node.className = "bubble bubble--error";
      node.style.setProperty("--member-color", "var(--danger)");
      node.innerHTML = `
        <span class="bubble__avatar">!</span>
        <div class="bubble__body">
          <div class="bubble__meta"><span class="bubble__name">진행 오류</span></div>
          <div class="bubble__text">${escapeHTML(entry.text).replace(/\n/g, "<br />")}</div>
          <div class="bubble__retry">
            <button class="action-button action-button--small" type="button" data-action="retry">다시 시도</button>
            <button class="action-button action-button--quiet action-button--small" type="button" data-action="settings">API 키 설정</button>
          </div>
        </div>`;
      node.querySelector('[data-action="retry"]').addEventListener("click", () => retry(entry));
      node.querySelector('[data-action="settings"]').addEventListener("click", openSettings);
    }

    if (!node) return;
    nodes.set(entry.id, node);
    els.transcript.append(node);
    if (entry.kind === "ai" || entry.kind === "minutes") updateEntryNode(entry);
    if (stick || entry.kind === "chair" || entry.kind === "error") scrollToBottom();
  }

  function updateEntryNode(entry) {
    const node = nodes.get(entry.id);
    if (!node) return;
    const stick = isNearBottom();
    const target = node.querySelector(".md");
    const streaming = entry.status === "streaming";
    node.classList.toggle("is-streaming", streaming && Boolean(entry.text));
    node.classList.toggle("is-waiting", streaming && !entry.text);
    if (streaming && !entry.text) {
      target.innerHTML = "<p>생각 중…</p>";
    } else {
      target.innerHTML = renderMarkdown(entry.text) + (entry.status === "aborted" ? '<p><em>(발언이 중간에 끊겼습니다)</em></p>' : "");
    }
    if (stick) scrollToBottom();
  }

  function retry(errorEntry) {
    const step = errorEntry.step || {};
    removeErrors();
    if (step.ask) {
      runtime.askQueue.unshift({ memberId: step.memberId, text: step.ask });
    } else if (step.kind === "minutes" && !nextStep()) {
      requestMinutes();
      return;
    } else {
      runtime.autoRunning = settings.autoRun;
      runtime.stepRequested = !settings.autoRun;
    }
    pump();
  }

  function requestMinutes() {
    if (runtime.busy) return;
    runtime.busy = true;
    updateControls();
    removeErrors();
    runMinutes().finally(() => {
      runtime.busy = false;
      renderStageInfo();
      updateControls();
    });
  }

  function renderMembers() {
    els.memberList.replaceChildren();
    orderedMembers().forEach((member, index, list) => {
      const node = els.memberTemplate.content.firstElementChild.cloneNode(true);
      node.dataset.memberId = member.id;
      node.style.setProperty("--member-color", member.color);
      node.classList.toggle("is-off", !member.enabled);
      node.querySelector(".member__avatar").textContent = member.badge;
      node.querySelector(".member__name").textContent = member.name;
      node.querySelector(".member__role-label").textContent = member.role || "역할 없음";
      const toggle = node.querySelector("[data-toggle]");
      const open = openMembers.has(member.id);
      node.classList.toggle("is-open", open);
      toggle.setAttribute("aria-expanded", String(open));
      node.querySelector('[data-move="-1"]').disabled = index === 0;
      node.querySelector('[data-move="1"]').disabled = index === list.length - 1;
      node.querySelector('[data-field="enabled"]').checked = member.enabled;
      node.querySelector('[data-field="role"]').value = member.role;
      node.querySelector('[data-field="persona"]').value = member.persona;
      const modelInput = node.querySelector('[data-field="model"]');
      modelInput.value = member.model;
      modelInput.setAttribute("list", `models-${member.provider}`);
      els.memberList.append(node);
    });
    renderMemberStates();
    renderSecretary();
    renderStage();
    renderAskButtons();
  }

  function renderMemberStates() {
    els.memberList.querySelectorAll(".member").forEach((node) => {
      const member = memberById(node.dataset.memberId);
      const state = node.querySelector(".member__state");
      let text = "대기";
      let cls = "";
      if (!member.enabled) text = "불참";
      else if (!hasKey(member)) { text = "API 키 필요"; cls = "is-warn"; }
      else if (runtime.speakingId === member.id) { text = "발언 중…"; cls = "is-live"; }
      else if (connection[member.provider] === "error") { text = "키 확인 필요"; cls = "is-warn"; }
      else if (meeting.started && meeting.spoken.includes(member.id)) text = `${meeting.round}R 완료`;
      else if (connection[member.provider] === "ok") text = "연결됨";
      state.textContent = text;
      state.className = `member__state ${cls}`;
      node.classList.toggle("is-speaking", runtime.speakingId === member.id);
    });
  }

  function renderSecretary() {
    els.secretary.replaceChildren(
      ...orderedMembers().map((member) => new Option(`${member.name} (${member.role || "참석자"})`, member.id)),
    );
    els.secretary.value = settings.secretaryId;
  }

  function renderStage() {
    const seats = [...orderedMembers(), { id: "chair", name: "의장 (나)", badge: "나", color: "var(--member-chair)", enabled: true }];
    els.stageSeats.replaceChildren(
      ...seats.map((seat, index) => {
        const node = document.createElement("div");
        node.className = "seat";
        node.dataset.seat = seat.id;
        node.style.left = `${((index + 1) / (seats.length + 1)) * 100}%`;
        node.style.setProperty("--member-color", seat.color);
        node.innerHTML = `
          <span class="seat__bubble">${seat.id === "chair" ? "발언!" : "발언 중"}</span>
          <span class="seat__avatar">${escapeHTML(seat.badge)}</span>
          <span class="seat__name">${escapeHTML(seat.name)}</span>`;
        node.classList.toggle("is-off", seat.id !== "chair" && !(seat.enabled && hasKey(seat)));
        return node;
      }),
    );
    renderSpeaking();
    renderStageInfo();
  }

  function renderSpeaking() {
    els.stageSeats.querySelectorAll(".seat").forEach((seat) => {
      if (seat.dataset.seat === "chair") return;
      seat.classList.toggle("is-speaking", seat.dataset.seat === runtime.speakingId);
    });
    renderMemberStates();
  }

  function flashChairSeat() {
    const seat = els.stageSeats.querySelector('[data-seat="chair"]');
    if (!seat) return;
    seat.classList.add("is-speaking");
    window.setTimeout(() => seat.classList.remove("is-speaking"), 1400);
  }

  function renderStageInfo(override) {
    let text = "회의 대기 중";
    if (override) text = override;
    else if (meeting.started && meeting.round > 0) {
      const done = !nextStep() && !runtime.busy;
      text = done ? "회의 종료" : `${meeting.round} / ${settings.rounds} 라운드 · ${phaseOf(meeting.round, settings.rounds).name}`;
    } else if (meeting.started) text = "회의 시작";
    els.stagePhase.textContent = text;
  }

  function renderAskButtons() {
    els.askButtons.replaceChildren(
      ...orderedMembers().map((member) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ask-chip";
        button.dataset.ask = member.id;
        button.style.setProperty("--member-color", member.color);
        button.textContent = `${member.name}에게`;
        button.disabled = !(member.enabled && hasKey(member));
        return button;
      }),
    );
  }

  function updateControls() {
    const step = nextStep();
    const hasAI = meeting.entries.some((e) => e.kind === "ai" && e.text);
    els.start.disabled = meeting.started || runtime.busy;
    els.start.textContent = !meeting.started ? "회의 시작" : step || runtime.busy ? "회의 진행 중" : "회의 종료";
    els.next.disabled = !meeting.started || runtime.busy || runtime.autoRunning || !step;
    els.next.textContent = step?.kind === "minutes" ? "다음: 회의록" : "다음 발언";

    if (runtime.autoRunning) {
      els.pause.disabled = false;
      els.pause.textContent = "일시정지";
      els.pause.dataset.mode = "pause";
    } else if (runtime.busy) {
      els.pause.disabled = !runtime.controller;
      els.pause.textContent = "발언 끊기";
      els.pause.dataset.mode = "abort";
    } else if (meeting.started && step) {
      els.pause.disabled = false;
      els.pause.textContent = "자동 진행";
      els.pause.dataset.mode = "resume";
    } else {
      els.pause.disabled = true;
      els.pause.textContent = "일시정지";
      els.pause.dataset.mode = "";
    }

    els.minutes.disabled = runtime.busy || !hasAI || !activeMembers().length;
    els.minutes.textContent = meeting.minutesDone ? "회의록 다시 쓰기" : "회의록 작성";
    els.export.disabled = !meeting.entries.length;
    const keyless = !members.some(hasKey);
    els.openSettings.classList.toggle("is-alert", keyless);
    renderMemberStates();
  }

  /* ======================================================================
     내보내기
     ====================================================================== */

  function meetingMarkdown() {
    const lines = ["# AI 기획 회의록", ""];
    lines.push(`- 일시: ${formatDate(new Date(meeting.startedAt || Date.now()))}`);
    lines.push(`- 안건: ${els.agenda.value.trim() || "(미정)"}`);
    if (els.context.value.trim()) lines.push(`- 배경·목표: ${els.context.value.trim().replace(/\n+/g, " / ")}`);
    lines.push(
      `- 참석자: ${orderedMembers()
        .filter((m) => meeting.entries.some((e) => e.memberId === m.id))
        .map((m) => `${m.name} (${m.role}, ${m.model})`)
        .concat("의장")
        .join(", ")}`,
    );

    const minutes = [...meeting.entries].reverse().find((e) => e.kind === "minutes" && e.text);
    if (minutes) {
      lines.push("", "---", "", `> 서기: ${minutes.name} (${minutes.model})`, "", minutes.text.trim());
    }

    lines.push("", "---", "", "## 회의 전문", "");
    for (const entry of meeting.entries) {
      if (entry.kind === "phase") lines.push(`### ${entry.text}`, "");
      else if (entry.kind === "chair") {
        const target = entry.targetId ? ` → ${memberById(entry.targetId)?.name}` : "";
        lines.push(`> **의장${target}**: ${entry.text.replace(/\n/g, "\n> ")}`, "");
      } else if (entry.kind === "ai" && entry.text) {
        lines.push(`**${entry.name}** · ${entry.ask ? "의장 질문에 답변" : entry.role}`, "", entry.text.trim(), "");
      }
    }
    return lines.join("\n").replace(/\n{3,}/g, "\n\n");
  }

  function downloadMarkdown() {
    const date = new Date(meeting.startedAt || Date.now());
    const name = `ai-meeting_${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}.md`;
    const blob = new Blob([meetingMarkdown()], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`${name} 파일로 저장했습니다.`);
  }

  async function copyText(text, button) {
    try {
      await navigator.clipboard.writeText(text);
      const original = button.textContent;
      button.textContent = "복사됨!";
      window.setTimeout(() => { button.textContent = original; }, 1400);
    } catch {
      setStatus("클립보드에 복사하지 못했습니다. .md 저장을 이용하세요.", true);
    }
  }

  /* ======================================================================
     API 키 설정
     ====================================================================== */

  function ensureDatalists() {
    Object.keys(PROVIDERS).forEach((provider) => {
      let list = document.getElementById(`models-${provider}`);
      if (!list) {
        list = document.createElement("datalist");
        list.id = `models-${provider}`;
        document.body.append(list);
      }
      list.replaceChildren(...modelLists[provider].map((id) => new Option(id, id)));
    });
  }

  function renderProviderFields() {
    els.providerFields.replaceChildren(
      ...Object.entries(PROVIDERS).map(([provider, info]) => {
        const node = document.createElement("div");
        node.className = "provider";
        node.style.setProperty("--member-color", info.color);
        node.innerHTML = `
          <div class="provider__head">
            <span class="provider__name">${escapeHTML(info.label)}</span>
            <a class="provider__link" href="${info.keyUrl}" target="_blank" rel="noopener noreferrer">키 발급 ↗</a>
          </div>
          <div class="provider__row">
            <input type="password" autocomplete="off" spellcheck="false" placeholder="${escapeHTML(info.hint)}" data-key="${provider}" aria-label="${escapeHTML(info.label)} API 키" />
            <button class="action-button action-button--small" type="button" data-check="${provider}">연결 확인</button>
          </div>
          <p class="provider__result" data-result="${provider}"></p>`;
        node.querySelector("input").value = keys[provider];
        return node;
      }),
    );
  }

  function openSettings() {
    renderProviderFields();
    els.rememberKeys.checked = Boolean(localStorage.getItem(STORE.keys));
    if (typeof els.settingsDialog.showModal === "function") els.settingsDialog.showModal();
    const firstEmpty = els.providerFields.querySelector("input[data-key]:placeholder-shown") || els.providerFields.querySelector("input");
    firstEmpty?.focus();
  }

  async function checkProvider(provider, key, { quiet = false } = {}) {
    const result = els.providerFields.querySelector(`[data-result="${provider}"]`);
    const show = (text, cls = "") => {
      if (!result) return;
      result.textContent = text;
      result.className = `provider__result ${cls}`;
    };
    if (!key) {
      show("키를 입력하세요.", "is-error");
      return;
    }
    show("확인 중…");
    try {
      const ids = await MODEL_LIST[provider](key);
      modelLists[provider] = ids;
      connection[provider] = "ok";
      ensureDatalists();
      const changes = [];
      members
        .filter((m) => m.provider === provider)
        .forEach((member) => {
          const picked = pickModel(provider, ids, member.model);
          if (picked && picked !== member.model) {
            changes.push(`${member.name}: ${member.model} → ${picked}`);
            member.model = picked;
          }
        });
      show(`연결됨 · 쓸 수 있는 모델 ${ids.length}개${changes.length ? ` · 목록에 없어 바꿈 (${changes.join(", ")})` : ""}`, "is-ok");
      if (changes.length) {
        renderMembers();
        saveAll();
        if (quiet) setStatus(`모델을 자동으로 맞췄습니다: ${changes.join(", ")}`);
      }
    } catch (error) {
      connection[provider] = "error";
      show(error.message.split("\n")[0], "is-error");
      if (quiet) setStatus(`${PROVIDERS[provider].label} 연결 확인 실패: ${error.message.split("\n")[0]}`, true);
    }
    renderMemberStates();
  }

  function saveKeys() {
    const changed = [];
    els.providerFields.querySelectorAll("input[data-key]").forEach((input) => {
      const provider = input.dataset.key;
      const value = input.value.trim();
      if (value !== keys[provider]) {
        changed.push(provider);
        connection[provider] = "";
      }
      keys[provider] = value;
    });
    if (els.rememberKeys.checked) writeJSON(STORE.keys, keys);
    else localStorage.removeItem(STORE.keys);
    renderMembers();
    updateControls();
    const count = Object.values(keys).filter(Boolean).length;
    setStatus(count ? `API 키 ${count}개가 준비되었습니다.${els.rememberKeys.checked ? " (이 브라우저에 저장됨)" : " (새로고침하면 사라집니다)"}` : "API 키가 비어 있습니다.");
    changed.filter((p) => keys[p] && !modelLists[p].length).forEach((p) => checkProvider(p, keys[p], { quiet: true }));
  }

  /* ======================================================================
     이벤트
     ====================================================================== */

  els.agenda.value = settings.agenda;
  els.context.value = settings.context;
  els.rounds.value = String(settings.rounds);
  els.length.value = settings.length;
  els.autoRun.checked = settings.autoRun;
  els.autoMinutes.checked = settings.autoMinutes;

  els.agenda.addEventListener("input", () => { settings.agenda = els.agenda.value; saveAll(); });
  els.context.addEventListener("input", () => { settings.context = els.context.value; saveAll(); });
  els.rounds.addEventListener("change", () => {
    settings.rounds = Number(els.rounds.value);
    renderStageInfo();
    updateControls();
    saveAll();
  });
  els.length.addEventListener("change", () => { settings.length = els.length.value; saveAll(); });
  els.autoRun.addEventListener("change", () => { settings.autoRun = els.autoRun.checked; saveAll(); });
  els.autoMinutes.addEventListener("change", () => { settings.autoMinutes = els.autoMinutes.checked; updateControls(); saveAll(); });
  els.secretary.addEventListener("change", () => { settings.secretaryId = els.secretary.value; saveAll(); });

  els.memberList.addEventListener("input", (event) => {
    const field = event.target.dataset.field;
    const node = event.target.closest(".member");
    if (!field || !node) return;
    const member = memberById(node.dataset.memberId);
    if (field === "enabled") {
      member.enabled = event.target.checked;
      node.classList.toggle("is-off", !member.enabled);
      renderStage();
      renderAskButtons();
      updateControls();
    } else {
      member[field] = event.target.value;
      if (field === "role") {
        node.querySelector(".member__role-label").textContent = member.role || "역할 없음";
        renderSecretary();
      }
    }
    saveAll();
  });

  els.memberList.addEventListener("click", (event) => {
    const toggle = event.target.closest("[data-toggle]");
    if (toggle) {
      const node = toggle.closest(".member");
      const id = node.dataset.memberId;
      const open = !openMembers.has(id);
      if (open) openMembers.add(id);
      else openMembers.delete(id);
      node.classList.toggle("is-open", open);
      toggle.setAttribute("aria-expanded", String(open));
      if (open) node.querySelector('[data-field="role"]').focus();
      return;
    }
    const button = event.target.closest("[data-move]");
    if (!button) return;
    const id = button.closest(".member").dataset.memberId;
    const index = settings.order.indexOf(id);
    const target = index + Number(button.dataset.move);
    if (target < 0 || target >= settings.order.length) return;
    [settings.order[index], settings.order[target]] = [settings.order[target], settings.order[index]];
    renderMembers();
    els.memberList.querySelector(`[data-member-id="${id}"] [data-move="${button.dataset.move}"]`)?.focus();
    updateControls();
    saveAll();
  });

  els.start.addEventListener("click", startMeeting);
  els.next.addEventListener("click", () => {
    runtime.stepRequested = true;
    pump();
  });
  els.pause.addEventListener("click", () => {
    const mode = els.pause.dataset.mode;
    if (mode === "pause") {
      runtime.autoRunning = false;
      setStatus("지금 발언이 끝나면 멈춥니다.");
    } else if (mode === "abort") {
      runtime.controller?.abort();
    } else if (mode === "resume") {
      runtime.autoRunning = true;
      pump();
    }
    updateControls();
  });
  els.minutes.addEventListener("click", requestMinutes);
  els.export.addEventListener("click", downloadMarkdown);
  els.reset.addEventListener("click", resetMeeting);

  els.chairForm.addEventListener("submit", (event) => {
    event.preventDefault();
    chairSpeak();
  });
  els.chairInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      chairSpeak();
    }
  });
  els.askButtons.addEventListener("click", (event) => {
    const button = event.target.closest("[data-ask]");
    if (button) chairSpeak(button.dataset.ask);
  });

  els.openSettings.addEventListener("click", openSettings);
  els.settingsClose.addEventListener("click", () => els.settingsDialog.close());
  els.settingsForm.addEventListener("submit", (event) => {
    event.preventDefault();
    saveKeys();
    els.settingsDialog.close();
  });
  els.providerFields.addEventListener("click", (event) => {
    const button = event.target.closest("[data-check]");
    if (!button) return;
    const provider = button.dataset.check;
    const input = els.providerFields.querySelector(`[data-key="${provider}"]`);
    checkProvider(provider, input.value.trim());
  });
  els.clearKeys.addEventListener("click", () => {
    els.providerFields.querySelectorAll("input[data-key]").forEach((input) => { input.value = ""; });
    els.rememberKeys.checked = false;
  });

  window.addEventListener("beforeunload", () => runtime.controller?.abort());

  /* ======================================================================
     시작
     ====================================================================== */

  ensureDatalists();
  renderMembers();
  meeting.entries.forEach(renderEntry);
  if (meeting.entries.length) {
    scrollToBottom();
    setStatus(
      meeting.started && nextStep()
        ? "지난 회의를 불러왔습니다. 다음 발언이나 자동 진행으로 이어가세요."
        : "지난 회의를 불러왔습니다. 새 회의를 누르면 처음부터 시작합니다.",
    );
  } else if (members.some(hasKey)) {
    setStatus("안건을 적고 회의 시작을 누르세요.");
  }
  renderStageInfo();
  updateControls();
})();
