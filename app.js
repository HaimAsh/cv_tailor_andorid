/* CV Tailor – runs entirely on the device; talks only to the chosen AI API (Gemini or Claude). */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  // Each provider keeps its own key and model, so switching back and forth loses nothing.
  const PROVIDERS = {
    gemini: {
      name: "Gemini", keyStore: "cvt.apiKey", modelStore: "cvt.model", defaultModel: "gemini-3.8-flash",
      placeholder: "AIza...",
      keyHint: 'יוצרים מפתח ב-<a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>. המפתח נשמר רק במכשיר הזה ונשלח רק ל-Google.',
    },
    claude: {
      name: "Claude", keyStore: "cvt.claudeKey", modelStore: "cvt.claudeModel", defaultModel: "claude-opus-5-5",
      placeholder: "sk-ant-...",
      keyHint: 'יוצרים מפתח ב-<a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">Claude Console</a>. המפתח נשמר רק במכשיר הזה ונשלח רק ל-Anthropic.',
    },
  };
  const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta/models/";
  const CLAUDE_API = "https://api.anthropic.com/v1/messages";
  const SPEED_LEVELS = ["fast", "balanced", "thorough"];

  let result = null;
  let lang = store.get("cvt.lang") || "same";
  let speed = SPEED_LEVELS.includes(store.get("cvt.speed")) ? store.get("cvt.speed") : "balanced";
  let busy = false;

  // ---------------- settings ----------------
  const provider = () => (PROVIDERS[store.get("cvt.provider")] ? store.get("cvt.provider") : "gemini");
  const P = () => PROVIDERS[provider()];
  const aiName = () => P().name;
  const apiKey = () => (store.get(P().keyStore) || "").trim();
  const model = () => (store.get(P().modelStore) || P().defaultModel).trim();
  function syncSetupNote() { $("setupNote").hidden = !!apiKey(); }

  // While the dialog is open, edits live in a draft per provider and are saved only on "save".
  let draft = null, draftProv = "gemini";
  function stashDraft() { draft[draftProv] = { key: $("apiKey").value.trim(), model: $("model").value.trim() }; }
  function showDraft(p) {
    draftProv = p; const cfg = PROVIDERS[p];
    for (const b of $("providerSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", b.dataset.v === p);
    $("apiKeyLabel").textContent = "מפתח API של " + cfg.name;
    $("apiKey").placeholder = cfg.placeholder;
    $("apiKey").value = draft[p].key;
    $("model").value = draft[p].model;
    $("keyHint").innerHTML = cfg.keyHint;
    $("modelHint").textContent = "ברירת המחדל: " + cfg.defaultModel;
  }
  function openSettings() {
    draft = {};
    for (const [p, cfg] of Object.entries(PROVIDERS))
      draft[p] = { key: (store.get(cfg.keyStore) || "").trim(), model: (store.get(cfg.modelStore) || cfg.defaultModel).trim() };
    showDraft(provider());
    $("apiKey").type = "password"; $("toggleKey").textContent = "הצגה";
    $("settings").showModal();
  }
  $("providerSeg").onclick = e => {
    const b = e.target.closest("button"); if (!b || b.dataset.v === draftProv) return;
    stashDraft(); showDraft(b.dataset.v);
  };
  $("settingsBtn").onclick = openSettings;
  $("setupBtn").onclick = openSettings;
  $("toggleKey").onclick = () => {
    const show = $("apiKey").type === "password";
    $("apiKey").type = show ? "text" : "password";
    $("toggleKey").textContent = show ? "הסתרה" : "הצגה";
  };
  $("settings").addEventListener("close", () => {
    if ($("settings").returnValue !== "save") return;
    stashDraft();
    for (const [p, cfg] of Object.entries(PROVIDERS)) {
      store.set(cfg.keyStore, draft[p].key);
      store.set(cfg.modelStore, draft[p].model || cfg.defaultModel);
    }
    store.set("cvt.provider", draftProv);
    syncSetupNote();
  });
  syncSetupNote();

  // ---------------- inputs ----------------
  for (const id of ["cvText", "jobText", "jobUrl", "extra"]) {
    const v = store.get("cvt." + id); if (v) $(id).value = v;
    $(id).addEventListener("input", () => store.set("cvt." + id, $(id).value));
  }
  function syncLang() { for (const b of $("langSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", b.dataset.v === lang); }
  $("langSeg").onclick = e => { const b = e.target.closest("button"); if (!b) return; lang = b.dataset.v; store.set("cvt.lang", lang); syncLang(); };
  syncLang();

  // Speed: how much the model thinks before it starts writing.
  const SPEED_HINTS = {
    fast: "המודל חושב פחות לפני שהוא כותב. הכי מהיר, אבל לפעמים ההתאמה פחות מדויקת.",
    balanced: "ברירת המחדל של המודל.",
    thorough: "המודל חושב יותר לפני שהוא כותב. איטי יותר וצורך יותר טוקנים.",
  };
  function syncSpeed() {
    for (const b of $("speedSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", b.dataset.v === speed);
    $("speedHint").textContent = SPEED_HINTS[speed];
  }
  $("speedSeg").onclick = e => { const b = e.target.closest("button"); if (!b) return; speed = b.dataset.v; store.set("cvt.speed", speed); syncSpeed(); };
  syncSpeed();

  function say(id, text, err) { const s = $(id); s.textContent = text || ""; s.className = "status" + (err ? " err" : ""); }

  const loaded = {};
  function loadScript(src) {
    return loaded[src] ||= new Promise((res, rej) => {
      const s = document.createElement("script"); s.src = src; s.onload = res;
      s.onerror = () => rej(new Error("load " + src)); document.head.appendChild(s);
    });
  }

  // ---------------- read an uploaded CV ----------------
  $("cvFile").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    say("cvStatus", "קורא את " + f.name + "...");
    try {
      const name = f.name.toLowerCase();
      let text = "";
      if (name.endsWith(".docx")) {
        await loadScript("vendor/mammoth.browser.min.js");
        text = (await window.mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() })).value;
      } else if (name.endsWith(".pdf") || f.type === "application/pdf") {
        await loadScript("vendor/pdf.min.js");
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
        const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
        const pages = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          const tc = await (await pdf.getPage(i)).getTextContent();
          let line = ""; const out = [];
          for (const it of tc.items) { line += it.str; if (it.hasEOL) { out.push(line); line = ""; } }
          if (line) out.push(line);
          pages.push(out.join("\n"));
        }
        text = pages.join("\n\n");
      } else {
        text = await f.text();
      }
      text = text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
      if (text.length < 50) throw new Error("empty");
      $("cvText").value = text; store.set("cvt.cvText", text);
      say("cvStatus", "הטקסט נטען מ-" + f.name + ". כדאי לעבור עליו ולוודא שלא חסר כלום.");
    } catch {
      say("cvStatus", "לא הצלחתי לחלץ טקסט מהקובץ. אם זה PDF סרוק, העתק את הטקסט והדבק אותו.", true);
    }
    e.target.value = "";
  };

  // ---------------- AI providers (Gemini / Claude) ----------------
  // Both providers stream their answer, so the app can show it while it is being written.
  class UserError extends Error {}
  const BUSY = [500, 502, 503, 504, 529];
  // An error the AI service returned. "busy" ones are worth retrying.
  class ApiError extends Error {
    constructor(status, msg, code, model) { super(msg || ""); Object.assign(this, { status, msg: msg || "", code: code || "", model }); }
    get busy() { return BUSY.includes(this.status); }
  }

  const GEMINI_FALLBACKS = ["gemini-3.7-flash", "gemini-3.5-flash"];
  const CLAUDE_FALLBACKS = ["claude-sonnet-5-5"];
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // Streams are cut off when nothing arrives for IDLE_MS (the model may think quietly for a while first), or after TOTAL_MS.
  const IDLE_MS = 180000, TOTAL_MS = 600000;

  // Sends one request and reads the server-sent events as they arrive, passing each parsed event to onEvent.
  // Returns {res, data} when the server answered with an HTTP error, {res} when the stream ended.
  async function stream(url, headers, body, onEvent) {
    const ctl = new AbortController();
    let idle = 0;
    const total = setTimeout(() => ctl.abort(), TOTAL_MS);
    const poke = () => { clearTimeout(idle); idle = setTimeout(() => ctl.abort(), IDLE_MS); };
    try {
      poke();
      const res = await fetch(url, {
        method: "POST", signal: ctl.signal,
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return { res, data: (Array.isArray(data) ? data[0] : data) || {} };
      }
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = "", m;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        poke();
        buf += dec.decode(value, { stream: true });
        while ((m = /\r?\n\r?\n/.exec(buf))) {
          const chunk = buf.slice(0, m.index); buf = buf.slice(m.index + m[0].length);
          const data = chunk.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).trimStart()).join("\n");
          if (!data || data === "[DONE]") continue;
          let ev; try { ev = JSON.parse(data); } catch { continue; }
          onEvent(ev);
        }
      }
      return { res };
    } catch (e) {
      if (e instanceof UserError || e instanceof ApiError) throw e;
      throw new UserError(ctl.signal.aborted ? `${aiName()} לא ענה בזמן. נסה שוב.` : `לא הצלחתי להתחבר ל-${aiName()}. בדוק את החיבור לאינטרנט.`);
    } finally { clearTimeout(idle); clearTimeout(total); ctl.abort(); }
  }

  // Retries when the service is busy, then falls back to the next model in the list.
  // attempt(model, plain) -> value. "plain" leaves out the speed setting, for models that reject it.
  async function withRetries(models, attempt, onRetry) {
    if (!apiKey()) { openSettings(); throw new UserError("צריך להכניס מפתח API בהגדרות."); }
    if (!navigator.onLine) throw new UserError("אין חיבור לאינטרנט.");
    let last;
    for (const m of models) {
      let plain = false;
      for (let tries = 0; tries < 3; tries++) {
        if (tries || m !== models[0]) onRetry?.(m === models[0] ? `${aiName()} עמוס, מנסה שוב (${tries + 1}/3)...` : `${aiName()} עמוס, מנסה עם ${m}...`);
        try { return { value: await attempt(m, plain), used: m }; }
        catch (e) {
          if (!(e instanceof ApiError)) throw e;
          if (e.status === 400 && !plain && /effort|thinking/i.test(e.msg)) { plain = true; tries--; continue; } // speed setting not supported here
          if (!e.busy) throw httpError(e);
          last = e;
          if (tries < 2) await sleep(tries === 0 ? 2000 : 5000);
        }
      }
    }
    throw httpError(last);
  }

  function httpError({ status, model: used, msg, code }) {
    const detail = ` (${status}${code ? " " + code : ""}${msg ? ": " + msg.slice(0, 160) : ""})`;
    if (status === 401 || (status === 400 && /API key/i.test(msg))) return new UserError("מפתח ה-API לא תקין. בדוק אותו בהגדרות.");
    if (status === 403) return new UserError("למפתח אין הרשאה לשירות. בדוק אותו בהגדרות." + detail);
    if (status === 404) return new UserError(`המודל ${used} לא נמצא. שנה אותו בהגדרות.`);
    if (/credit balance/i.test(msg)) return new UserError("אין מספיק יתרה בחשבון Claude. הוסף קרדיט ב-Claude Console." + detail);
    if (status === 429 || code === "RESOURCE_EXHAUSTED") return new UserError(`הגעת למגבלת השימוש של ${aiName()}. חכה דקה ונסה שוב.` + detail);
    if (status >= 500) return new UserError(`${aiName()} עמוס כרגע גם אחרי כמה ניסיונות. נסה שוב בעוד כמה דקות.` + detail);
    return new UserError(`${aiName()} החזיר שגיאה` + detail);
  }

  const withFallbacks = list => [model(), ...list.filter(m => m !== model())];

  // ---- speed: how much the model thinks before it writes ----
  // "balanced" sends nothing, so each model uses its own default.
  const CLAUDE_EFFORT = { fast: "low", thorough: "high" };
  const GEMINI_THINKING = { fast: "low", thorough: "high" };
  const CLAUDE_EFFORT_OK = /^claude-(fable|mythos|opus-5|opus-4-[5-9]|sonnet-5|sonnet-4-6|haiku-5)/;
  const GEMINI_THINKING_OK = /^gemini-([3-9]|\d\d)/; // thinkingLevel arrived with Gemini 3

  // ---- Gemini ----
  // One streamed request. onText sees the answer grow.
  async function geminiOnce(m, body, onText) {
    let text = "", finish = "", blocked = false, meta = [];
    const { res, data } = await stream(GEMINI_API + encodeURIComponent(m) + ":streamGenerateContent?alt=sse", { "x-goog-api-key": apiKey() }, body, ev => {
      if (ev.error) throw new ApiError(ev.error.code || 500, ev.error.message, ev.error.status, m);
      if (ev.promptFeedback?.blockReason) blocked = true;
      const c = ev.candidates?.[0]; if (!c) return;
      if (c.finishReason) finish = c.finishReason;
      const um = c.urlContextMetadata?.urlMetadata || c.url_context_metadata?.url_metadata;
      if (um?.length) meta = um;
      const t = (c.content?.parts || []).filter(p => !p.thought && p.text).map(p => p.text).join("");
      if (t) { text += t; onText?.(text); }
    });
    if (data) throw new ApiError(res.status, data.error?.message, data.error?.status, m);
    if (blocked || finish === "SAFETY") throw new UserError("Gemini סירב לעבד את הטקסט. בדוק מה הודבק.");
    if (!finish) throw new ApiError(502, "the answer stopped in the middle", "", m); // connection dropped: try again
    if (!text) throw new UserError(`לא התקבלה תשובה מ-Gemini (${finish}). נסה שוב.`);
    if (finish === "MAX_TOKENS") throw new UserError("התשובה של Gemini נקטעה כי הייתה ארוכה מדי. נסה שוב או בקש קורות חיים קצרים יותר.");
    return { text, meta };
  }
  const geminiThinking = (m, level, plain) => (level && !plain && GEMINI_THINKING_OK.test(m) ? { thinkingConfig: { thinkingLevel: level } } : {});

  async function gemini(build, onText, onRetry) {
    return (await withRetries(withFallbacks(GEMINI_FALLBACKS), (m, plain) => geminiOnce(m, build(m, plain), onText), onRetry)).value;
  }

  // ---- Claude (Messages API, called straight from the browser) ----
  // Models that accept server-side refusal fallbacks and the newer web fetch tool.
  const CLAUDE_FALLBACK_OK = /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/;
  const CLAUDE_NEW_TOOLS = /^claude-(fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6|haiku-5)/;
  const CLAUDE_STREAM_ERRORS = { overloaded_error: 529, api_error: 500, rate_limit_error: 429 };

  // One streamed request. Rebuilds the message from the events; onMessage sees it grow.
  async function claudeOnce(m, body, onMessage) {
    const fb = CLAUDE_FALLBACK_OK.test(m);
    const msg = { content: [], stop_reason: null }, json = {};
    const { res, data } = await stream(CLAUDE_API, {
      "x-api-key": apiKey(),
      "anthropic-version": "2026-10-21",
      "anthropic-dangerous-direct-browser-access": "true", // the key belongs to the user and stays on their device
      ...(fb ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
    }, { ...body, model: m, stream: true, ...(fb ? { fallbacks: "default" } : {}) }, ev => {
      const b = msg.content[ev.index], d = ev.delta;
      switch (ev.type) {
        case "content_block_start": msg.content[ev.index] = { ...ev.content_block }; break;
        case "content_block_delta":
          if (!b || !d) break;
          if (d.type === "text_delta") b.text = (b.text || "") + d.text;
          else if (d.type === "thinking_delta") b.thinking = (b.thinking || "") + d.thinking;
          else if (d.type === "signature_delta") b.signature = (b.signature || "") + d.signature;
          else if (d.type === "input_json_delta") json[ev.index] = (json[ev.index] || "") + d.partial_json;
          else if (d.type === "citations_delta") (b.citations ||= []).push(d.citation);
          break;
        case "content_block_stop":
          if (b && json[ev.index] != null) try { b.input = JSON.parse(json[ev.index] || "{}"); } catch {}
          break;
        case "message_delta": if (ev.delta?.stop_reason) msg.stop_reason = ev.delta.stop_reason; break;
        case "error": throw new ApiError(CLAUDE_STREAM_ERRORS[ev.error?.type] || 400, ev.error?.message, ev.error?.type, m);
      }
      onMessage?.(msg.content.filter(Boolean));
    });
    if (data) throw new ApiError(res.status, data.error?.message, data.error?.type, m);
    if (!msg.stop_reason) throw new ApiError(502, "the answer stopped in the middle", "", m); // connection dropped: try again
    msg.content = msg.content.filter(Boolean);
    return msg;
  }

  // Sends one request, resuming when the server pauses a long tool turn. Returns all content blocks.
  // build.body(model, plain) gives the request fields; onBlocks sees every block so far, as they stream in.
  async function claude(build, onBlocks, onRetry) {
    let content = [], msg, used;
    for (let turn = 0; turn < 5; turn++) {
      const messages = content.length ? [...build.messages, { role: "assistant", content }] : build.messages;
      const sent = content;
      ({ value: msg, used } = await withRetries(turn ? [used] : withFallbacks(CLAUDE_FALLBACKS),
        (m, plain) => claudeOnce(m, { ...build.body(m, plain), messages }, blocks => onBlocks?.([...sent, ...blocks])), onRetry));
      content = [...content, ...msg.content];
      if (msg.stop_reason !== "pause_turn") break;
    }
    if (msg.stop_reason === "refusal") throw new UserError("Claude סירב לעבד את הטקסט. בדוק מה הודבק.");
    if (msg.stop_reason === "max_tokens") throw new UserError("התשובה של Claude נקטעה כי הייתה ארוכה מדי. נסה שוב או בקש קורות חיים קצרים יותר.");
    return { content, used };
  }
  const textOf = blocks => blocks.filter(b => b.type === "text").map(b => b.text || "").join("");
  const claudeEffort = (m, effort, plain) => (effort && !plain && CLAUDE_EFFORT_OK.test(m) ? effort : undefined);

  // Converts the Gemini-style schema below into the JSON Schema Claude's structured outputs expect.
  function toJsonSchema(s) {
    const out = { type: s.type.toLowerCase() };
    if (s.enum) out.enum = s.enum;
    if (s.items) out.items = toJsonSchema(s.items);
    if (s.properties) {
      out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toJsonSchema(v)]));
      out.required = s.required; out.additionalProperties = false;
    }
    return out;
  }

  // ---- what the app asks for, on whichever provider is selected ----
  const FETCH_FAILED = new UserError("לא הצלחתי לקרוא את הדף. העתק את תיאור המשרה מהאתר והדבק אותו בתיבה.");

  // Copying a page out needs little thought, so this always runs at the lowest thinking level.
  // onText sees the posting text as it is written.
  async function readJobPosting(url, prompt, onText, onRetry) {
    if (provider() === "claude") {
      // Only the text written after the last fetch is the posting (earlier text is Claude narrating).
      const posting = blocks => {
        const lastFetch = blocks.map(b => b.type).lastIndexOf("web_fetch_tool_result");
        return lastFetch < 0 ? "" : textOf(blocks.slice(lastFetch + 1));
      };
      const { content } = await claude({
        messages: [{ role: "user", content: prompt }],
        body: (m, plain) => ({
          max_tokens: 16000,
          ...(claudeEffort(m, "low", plain) ? { output_config: { effort: "low" } } : {}),
          // "direct" turns off dynamic filtering: Claude reads the page itself instead of writing code to filter it first.
          tools: [CLAUDE_NEW_TOOLS.test(m)
            ? { type: "web_fetch_20260318", name: "web_fetch", max_uses: 3, max_content_tokens: 40000, allowed_callers: ["direct"] }
            : { type: "web_fetch_20250910", name: "web_fetch", max_uses: 3, max_content_tokens: 40000 }],
        }),
      }, blocks => onText(posting(blocks)), onRetry);
      const results = content.filter(b => b.type === "web_fetch_tool_result");
      if (results.length && !results.some(r => r.content?.type === "web_fetch_result")) throw FETCH_FAILED;
      return posting(content) || textOf(content);
    }
    const { text, meta } = await gemini((m, plain) => ({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      tools: [{ url_context: {} }],
      generationConfig: geminiThinking(m, "low", plain),
    }), onText, onRetry);
    const failed = meta.length && meta.every(m => !/SUCCESS/.test(m.urlRetrievalStatus || m.url_retrieval_status || ""));
    if (failed) throw FETCH_FAILED;
    return text;
  }

  // onText sees the JSON text as it is written.
  async function generateJson(prompt, schema, onText, onRetry) {
    if (provider() === "claude") {
      const { content } = await claude({
        messages: [{ role: "user", content: prompt }],
        body: (m, plain) => ({
          max_tokens: 32000, // thinking counts toward this too
          // An undefined effort is left out of the JSON, so the model uses its default.
          output_config: { format: { type: "json_schema", schema: toJsonSchema(schema) }, effort: claudeEffort(m, CLAUDE_EFFORT[speed], plain) },
        }),
      }, blocks => onText(textOf(blocks)), onRetry);
      const text = textOf(content);
      if (!text) throw new UserError("לא התקבלה תשובה מ-Claude. נסה שוב.");
      return text;
    }
    const { text } = await gemini((m, plain) => ({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: schema, ...geminiThinking(m, GEMINI_THINKING[speed], plain) },
    }), onText, onRetry);
    return text;
  }

  // ---------------- step 2: read the job posting ----------------
  $("fetchBtn").onclick = async () => {
    const url = $("jobUrl").value.trim();
    if (!/^https?:\/\/\S+\.\S+/i.test(url)) { say("jobStatus", "הכנס קישור מלא שמתחיל ב-https://", true); return; }
    if (/linkedin\.com/i.test(url)) { say("jobStatus", "LinkedIn חוסם קריאה אוטומטית. העתק את תיאור המשרה מהאפליקציה והדבק אותו בתיבה.", true); return; }
    const before = $("jobText").value;
    $("fetchBtn").disabled = true; $("goBtn").disabled = true;
    say("jobStatus", `${aiName()} קורא את דף המשרה...`);
    let writing = false;
    // The posting appears in the box as it is written.
    const onText = t => {
      if (!t.trim() || /^\s*FETCH_FAILED/.test(t)) return;
      if (!writing) { writing = true; say("jobStatus", `${aiName()} מעתיק את תיאור המשרה...`); }
      $("jobText").value = t.replace(/^```\w*\n?/, "");
    };
    try {
      const text = await readJobPosting(url,
`Open this job posting: ${url}

Copy out the complete job posting text: job title, company, location, description, responsibilities, requirements and nice-to-haves. Keep the original language and wording, as plain text with line breaks. Leave out site navigation, cookie notices and unrelated jobs.
If you cannot open the page, or it is not a job posting, reply with exactly: FETCH_FAILED`, onText, m => say("jobStatus", m));
      if (/FETCH_FAILED/.test(text) || text.trim().length < 150) throw FETCH_FAILED;
      const clean = text.replace(/^```\w*\n?|```$/g, "").trim();
      $("jobText").value = clean; store.set("cvt.jobText", clean);
      say("jobStatus", "תיאור המשרה נטען. עבור עליו בקצרה וודא שזו המשרה הנכונה.");
    } catch (e) {
      $("jobText").value = before;
      say("jobStatus", e instanceof UserError ? e.message : "משהו השתבש. אפשר להדביק את תיאור המשרה ידנית.", true);
    } finally { $("fetchBtn").disabled = busy; $("goBtn").disabled = busy; }
  };

  // ---------------- step 3: tailor ----------------
  const STR = { type: "STRING" }, STRS = { type: "ARRAY", items: STR };
  // propertyOrdering: Gemini otherwise writes fields in alphabetical order; this keeps the CV before the notes about it.
  const obj = (props, required = Object.keys(props)) => ({ type: "OBJECT", properties: props, required, propertyOrdering: Object.keys(props) });
  const SCHEMA = obj({
    language: { type: "STRING", enum: ["he", "en"] },
    job: obj({ title: STR, company: STR }),
    cv: obj({
      name: STR, headline: STR, contact: STRS, summary: STR,
      sections: { type: "ARRAY", items: obj({
        heading: STR,
        kind: { type: "STRING", enum: ["entries", "tags", "text"] },
        entries: { type: "ARRAY", items: obj({ title: STR, org: STR, dates: STR, location: STR, bullets: STRS }) },
        tags: STRS, text: STR,
      }) },
    }),
    match: obj({ score: { type: "INTEGER" }, matched: STRS, missing: STRS }),
    changes: STRS,
  });

  const LANG_RULES = {
    en: "Write the tailored CV in English.",
    he: "Write the tailored CV in Hebrew (keep technology names, company names and degree names in their usual English form where that is standard in Israeli tech CVs).",
    same: "Write the tailored CV in the same language as the original CV.",
  };

  function buildPrompt(cvText, jobText, url, extra) {
    return `You are an expert technical recruiter and CV writer for software developers. Tailor the candidate's CV to the specific job below.

STRICT RULES
- Never invent or inflate anything: no new employers, titles, dates, degrees, certifications, technologies, numbers or achievements that are not in the original CV. You may rephrase, reorder, merge, shorten, remove, and choose what to emphasize.
- Mirror the job's wording and keywords only where the original CV genuinely supports them (this helps ATS matching).
- Put the most job-relevant experience, projects and skills first; trim or drop what is irrelevant to this job.
- Rewrite the headline and summary specifically for this role (2-4 sentence summary).
- Bullets: start with a strong verb, concrete, at most ~25 words each, 2-5 bullets per role (fewer for old or irrelevant roles).
- Keep contact details exactly as written in the original.
- Target length: fits 1-2 A4 pages; about 1 page if the candidate has under 5 years of experience, unless the extra instructions say otherwise.
- ${LANG_RULES[lang] || LANG_RULES.same}
- "language" is the language of the CV you wrote: "he" or "en".
- Sections: kind "entries" for experience, projects, education, military service (fill entries; tags [] and text ""); kind "tags" for skills or languages (fill tags); kind "text" for free text. Use "" or [] for fields that do not apply.
- "match.score" is 0-100. "match.matched": job requirements the CV covers (short labels). "match.missing": important job requirements the CV shows no evidence for (short labels).
- "changes": 3-6 short sentences in Hebrew explaining what you changed and why.
- Emphasis: in the summary and in bullets, wrap the single most important result, number or scale (e.g. **40% faster**, **200K users**) in **double asterisks** — only when it is in the original, at most one per bullet. Use no other markdown anywhere.
- Skills section: group skills into 3-6 categories; each tag is one category written as "Category: item, item, item" (e.g. "Backend: Node.js, TypeScript, Express").

EXTRA INSTRUCTIONS FROM THE CANDIDATE
${extra || "(none)"}

JOB POSTING ${url ? "(" + url + ")" : ""}
<<<
${jobText}
>>>

ORIGINAL CV
<<<
${cvText}
>>>`;
  }

  // Best-effort parse of JSON that is still arriving: closes the open strings, arrays and objects.
  // Returns null when there is nothing usable yet.
  function parsePartial(s) {
    const stack = [];
    let inStr = false, esc = false, isKey = false, expectKey = false;
    let cut = -1, close = ""; // the last point where the text can end cleanly, and what closes it there
    const closers = () => stack.map(c => (c === "{" ? "}" : "]")).reverse().join("");
    const mark = i => { cut = i; close = closers(); };
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') { inStr = false; if (!isKey) mark(i + 1); }
        continue;
      }
      if (ch === '"') { inStr = true; isKey = expectKey && stack.at(-1) === "{"; }
      else if (ch === "{" || ch === "[") { stack.push(ch); expectKey = ch === "{"; mark(i + 1); }
      else if (ch === "}" || ch === "]") { stack.pop(); expectKey = false; mark(i + 1); }
      else if (ch === ",") expectKey = stack.at(-1) === "{";
      else if (ch === ":") expectKey = false;
      else if (/[\w.+-]/.test(ch) && i + 1 < s.length && !/[\w.+-]/.test(s[i + 1])) mark(i + 1); // end of a number or true/false/null
    }
    if (inStr && !isKey) { // a string value cut in the middle: show what there is of it
      const head = (esc ? s.slice(0, -1) : s).replace(/\\u[0-9a-fA-F]{0,3}$/, "");
      try { return JSON.parse(head + '"' + closers()); } catch {}
    }
    if (cut < 0) return null;
    try { return JSON.parse(s.slice(0, cut) + close); } catch { return null; }
  }
  const stripFence = t => t.replace(/^\s*```(?:json)?\s*/, "");

  // Draws the CV while it is being written, a few times a second.
  function livePreview(onData) {
    let latest = "", timer = 0, stopped = false;
    const draw = () => {
      timer = 0; if (stopped) return;
      const d = parsePartial(stripFence(latest));
      if (!d?.cv) return;
      $("cvView").replaceChildren(renderPaper(d));
      onData(d);
    };
    return {
      push(text) { latest = text; if (!timer && !stopped) timer = setTimeout(draw, 150); },
      stop() { stopped = true; clearTimeout(timer); },
    };
  }

  const CV_EMPTY = $("cvView").innerHTML;
  let clock = 0;
  function setBusy(on, msg) {
    busy = on;
    $("goBtn").disabled = on; $("fetchBtn").disabled = on;
    $("thinking").hidden = !on; $("thinkingText").textContent = msg || "";
    clearInterval(clock); $("thinkingTime").textContent = "";
    if (on) {
      const t0 = Date.now(), show = () => { $("thinkingTime").textContent = Math.round((Date.now() - t0) / 1000) + " שנ׳"; };
      show(); clock = setInterval(show, 1000);
      $("actions").hidden = true;
    }
  }

  $("form").onsubmit = async e => {
    e.preventDefault(); if (busy) return;
    say("formStatus", "");
    const cvText = $("cvText").value.trim(), jobText = $("jobText").value.trim();
    if (cvText.length < 200) { say("formStatus", "חסרים קורות חיים: העלה קובץ או הדבק את הטקסט המלא.", true); $("cvText").focus(); return; }
    if (jobText.length < 150) { say("formStatus", "חסר תיאור משרה: קרא אותו מהקישור או הדבק אותו.", true); $("jobText").focus(); return; }
    setBusy(true, `${aiName()} קורא את המשרה ומתכנן את ההתאמה...`);
    selectTab(true);
    if (window.matchMedia("(max-width: 979px)").matches) $("result").scrollIntoView({ behavior: "smooth", block: "start" });
    // Status follows what is arriving: first the CV itself, then the match notes.
    let phase = "";
    const preview = livePreview(d => {
      const next = d.match || d.changes ? `${aiName()} מסכם מה השתנה...` : `${aiName()} כותב את קורות החיים...`;
      if (next !== phase) $("thinkingText").textContent = phase = next;
    });
    try {
      const text = await generateJson(
        buildPrompt(cvText.slice(0, 30000), jobText.slice(0, 20000), $("jobUrl").value.trim(), $("extra").value.trim()),
        SCHEMA, t => preview.push(t), m => { phase = ""; $("thinkingText").textContent = m; });
      preview.stop();
      let data;
      try { data = JSON.parse(stripFence(text).replace(/```\s*$/, "")); } catch { throw new UserError(`התשובה של ${aiName()} הגיעה בפורמט לא תקין. נסה שוב.`); }
      if (!data?.cv?.sections) throw new UserError(`התשובה של ${aiName()} חסרה. נסה שוב.`);
      result = data; store.set("cvt.result", JSON.stringify(result));
      render();
      say("formStatus", "מוכן. בדוק את התוצאה ואת \"מה השתנה\" לפני השליחה.");
    } catch (err) {
      preview.stop();
      if (result) render(); else $("cvView").innerHTML = CV_EMPTY; // drop the half-written preview
      say("formStatus", err instanceof UserError ? err.message : "משהו השתבש. נסה שוב.", true);
    } finally { setBusy(false); if (result) $("actions").hidden = false; }
  };

  // ---------------- rendering ----------------
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  const isRtl = d => d?.language === "he";

  // ---- design (template + accent color) ----
  const TEMPLATES = ["classic", "modern", "compact"];
  const ACCENTS = [
    { v: "#2F5D50", name: "ירוק" }, { v: "#1F3A5F", name: "כחול כהה" }, { v: "#1C64A6", name: "כחול" },
    { v: "#7A2E3A", name: "בורדו" }, { v: "#3A4048", name: "אפור פחם" },
  ];
  let tpl = TEMPLATES.includes(store.get("cvt.tpl")) ? store.get("cvt.tpl") : "classic";
  let accent = ACCENTS.some(a => a.v === store.get("cvt.accent")) ? store.get("cvt.accent") : ACCENTS[0].v;
  function mix(hex, t) { // blend toward white
    const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map(x => Math.round(x + (255 - x) * t));
    return "#" + c.map(x => x.toString(16).padStart(2, "0")).join("").toUpperCase();
  }

  // "**x**" -> bold segments; stray markdown removed
  function segments(text) {
    return String(text || "").split(/\*\*(.+?)\*\*/g).map((t, i) => ({ t: t.replace(/\*\*/g, ""), b: i % 2 === 1 })).filter(x => x.t);
  }
  function rich(tag, cls, text) {
    const n = el(tag, cls);
    for (const s of segments(text)) n.append(s.b ? el("strong", null, s.t) : document.createTextNode(s.t));
    return n;
  }
  const skillGroup = t => { const m = /^([^:]{1,40}):\s*(.+)$/.exec(t); return m ? { label: m[1].trim(), items: m[2].trim() } : null; };

  function renderPaper(data) {
    const p = el("article", "paper cv t-" + tpl);
    p.style.setProperty("--cv-accent", accent);
    p.style.setProperty("--cv-tint", mix(accent, 0.72));
    p.dir = isRtl(data) ? "rtl" : "ltr"; p.lang = isRtl(data) ? "he" : "en";
    const cv = data.cv || {};
    const head = el("header", "cv-head"), id = el("div", "cv-id");
    id.append(el("h1", null, cv.name || ""));
    if (cv.headline) id.append(el("p", "headline", cv.headline));
    head.append(id);
    if (cv.contact?.length) { const c = el("div", "contact"); cv.contact.forEach(x => c.append(el("span", null, x))); head.append(c); }
    p.append(head);
    if (cv.summary) p.append(rich("p", "summary", cv.summary));
    for (const s of cv.sections || []) {
      p.append(el("h2", null, s.heading || ""));
      if (s.kind === "tags") {
        const tags = s.tags || [];
        if (tags.length && tags.every(skillGroup)) {
          const box = el("div", "skills");
          for (const g of tags.map(skillGroup)) { const r = el("p", "skill-row"); r.append(el("strong", null, g.label + ": "), document.createTextNode(g.items)); box.append(r); }
          p.append(box);
        } else p.append(el("p", null, tags.join(" · ")));
      }
      else if (s.kind === "text") p.append(rich("p", null, s.text || ""));
      else for (const en of s.entries || []) {
        const box = el("div", "entry"), eh = el("div", "entry-head");
        const t = el("div", "entry-title", en.title || "");
        if (en.org) { t.append(document.createTextNode(en.title ? ", " : "")); t.append(el("span", "org", en.org)); }
        eh.append(t);
        const meta = [en.dates, en.location].filter(Boolean).join(" · ");
        if (meta) eh.append(el("div", "meta", meta));
        box.append(eh);
        if (en.bullets?.length) { const ul = el("ul"); en.bullets.forEach(b => ul.append(rich("li", null, b))); box.append(ul); }
        p.append(box);
      }
    }
    return p;
  }

  function syncDesign() {
    for (const b of $("tplSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", b.dataset.v === tpl);
    for (const b of $("accentRow").querySelectorAll("button")) b.setAttribute("aria-pressed", b.dataset.v === accent);
  }
  for (const a of ACCENTS) {
    const b = el("button", "swatch"); b.type = "button"; b.dataset.v = a.v; b.title = a.name;
    b.setAttribute("aria-label", "צבע " + a.name); b.style.background = a.v; $("accentRow").append(b);
  }
  $("tplSeg").onclick = e => { const b = e.target.closest("button"); if (!b) return; tpl = b.dataset.v; store.set("cvt.tpl", tpl); syncDesign(); render(); };
  $("accentRow").onclick = e => { const b = e.target.closest("button"); if (!b) return; accent = b.dataset.v; store.set("cvt.accent", accent); syncDesign(); render(); };
  syncDesign();

  function renderNotes(data) {
    const w = el("div", "notes"), m = data.match || {};
    if (typeof m.score === "number") {
      const c = el("div", "card"); c.append(el("h3", null, "התאמה משוערת למשרה"));
      const row = el("div", "meter"), tr = el("div", "track"), f = el("div", "fill");
      f.style.width = Math.max(0, Math.min(100, m.score)) + "%"; tr.append(f);
      row.append(el("b", null, Math.round(m.score) + "%"), tr); c.append(row); w.append(c);
    }
    if (m.matched?.length) { const c = el("div", "card"); c.append(el("h3", null, "דרישות שקורות החיים מכסים")); const ch = el("div", "chips"); m.matched.forEach(x => ch.append(el("span", "chip", x))); c.append(ch); w.append(c); }
    if (m.missing?.length) {
      const c = el("div", "card"); c.append(el("h3", null, "דרישות שלא מופיעות אצלך"));
      c.append(el("p", "hint", "הן לא נוספו לקורות החיים. אם יש לך ניסיון בהן, הוסף אותו לטקסט המקורי והרץ שוב."));
      const ch = el("div", "chips"); ch.style.marginTop = "8px"; m.missing.forEach(x => ch.append(el("span", "chip miss", x))); c.append(ch); w.append(c);
    }
    if (data.changes?.length) { const c = el("div", "card"); c.append(el("h3", null, "מה שונה ולמה")); const ul = el("ul"); data.changes.forEach(x => ul.append(el("li", null, x))); c.append(ul); w.append(c); }
    return w;
  }

  function render() {
    if (!result) return;
    $("cvView").replaceChildren(renderPaper(result));
    $("notesView").replaceChildren(renderNotes(result));
    $("actions").hidden = false; $("design").hidden = false;
  }

  function selectTab(cv) {
    $("tabCv").setAttribute("aria-selected", cv); $("tabNotes").setAttribute("aria-selected", !cv);
    $("cvView").hidden = !cv; $("notesView").hidden = cv;
  }
  $("tabCv").onclick = () => selectTab(true);
  $("tabNotes").onclick = () => selectTab(false);

  try { const saved = store.get("cvt.result"); if (saved) { result = JSON.parse(saved); render(); } } catch {}

  // ---------------- exports ----------------
  function fileBase() {
    const n = (result.cv?.name || "CV").replace(/\(.*?\)/g, "").trim() || "CV";
    const j = [result.job?.company, result.job?.title].filter(Boolean).join(" - ");
    return ("CV - " + n + (j ? " - " + j : "")).replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  }

  async function buildDocx() {
    await loadScript("vendor/docx.umd.js");
    const D = window.docx, rtl = isRtl(result), cv = result.cv;
    const FONT = "Arial", ACC = accent.slice(1), TINT = mix(accent, 0.72).slice(1), GREY = "5C6570", WHITE = "FFFFFF";
    const compact = tpl === "compact", modern = tpl === "modern";
    const BODY = compact ? 19 : 21;                        // half-points
    const M = { top: modern ? 567 : 850, bottom: 850, side: 900 };  // twips
    const run = (text, o = {}) => new D.TextRun({ text, font: { ascii: FONT, hAnsi: FONT, cs: FONT, eastAsia: FONT },
      size: o.size || BODY, sizeComplexScript: o.size || BODY, bold: !!o.bold, boldComplexScript: !!o.bold, color: o.color, rightToLeft: rtl });
    const richRuns = (text, o = {}) => segments(text).map(sg => run(sg.t, { ...o, bold: o.bold || sg.b }));
    const para = (children, o = {}) => new D.Paragraph(Object.assign(
      { children, bidirectional: rtl, spacing: { before: o.before ?? 0, after: o.after ?? (compact ? 30 : 60), line: compact ? 250 : 264 }, keepNext: !!o.keepNext }, o.extra || {}));
    // Modern header: shaded paragraphs whose same-colored borders pad the band past the text.
    const edge = { style: D.BorderStyle.SINGLE, size: 6, color: ACC, space: 10 };
    const band = modern ? { shading: { type: D.ShadingType.CLEAR, fill: ACC, color: "auto" }, border: { top: edge, bottom: edge, left: edge, right: edge } } : {};
    const kids = [];
    const onBand = modern ? WHITE : undefined;
    const nameRun = run(cv.name || "", { size: compact ? 32 : 36, bold: true, color: onBand });
    const hl = cv.headline ? [run(cv.headline, { size: compact ? 21 : 23, color: modern ? WHITE : ACC })] : [];
    const contact = cv.contact?.length ? [run(cv.contact.join("  |  "), { size: compact ? 18 : 19, color: modern ? "E8EEEC" : GREY })] : [];
    if (compact) {
      kids.push(para(hl.length ? [nameRun, run("   "), ...hl] : [nameRun], { after: 30 }));
      if (contact.length) kids.push(para(contact, { after: 100, extra: { border: { bottom: { color: ACC, space: 4, style: D.BorderStyle.SINGLE, size: 12 } } } }));
    } else {
      const lines = [[nameRun], hl, contact].filter(l => l.length);
      lines.forEach((l, i) => kids.push(para(l, { after: modern ? (i === lines.length - 1 ? 0 : 40) : (i === lines.length - 1 ? 160 : 30), extra: band })));
    }
    if (modern) kids.push(para([run("")], { after: 120 }));
    if (cv.summary) kids.push(para(richRuns(cv.summary), { after: compact ? 80 : 120 }));

    for (const s of cv.sections || []) {
      kids.push(para([run(s.heading || "", { size: compact ? 20 : 22, bold: true, color: ACC })], {
        before: compact ? 120 : 200, after: compact ? 40 : 80, keepNext: true,
        extra: compact ? {} : { border: { bottom: { color: modern ? TINT : "C9CFC7", space: 2, style: D.BorderStyle.SINGLE, size: modern ? 12 : 8 } } } }));
      if (s.kind === "tags") {
        const tags = s.tags || [];
        if (tags.length && tags.every(skillGroup)) for (const g of tags.map(skillGroup)) kids.push(para([run(g.label + ": ", { bold: true }), run(g.items)], { after: 20 }));
        else kids.push(para([run(tags.join(" · "))]));
      }
      else if (s.kind === "text") kids.push(para(richRuns(s.text || "")));
      else for (const en of s.entries || []) {
        const meta = [en.dates, en.location].filter(Boolean).join(" · ");
        const head = [run(en.title || "", { bold: true })];
        if (en.org) head.push(run((en.title ? ", " : "") + en.org, { color: modern ? ACC : undefined, bold: modern }));
        if (compact && meta) head.push(run("   " + meta, { size: 18, color: GREY }));
        kids.push(para(head, { before: compact ? 60 : 100, after: 0, keepNext: true }));
        if (!compact && meta) kids.push(para([run(meta, { size: 19, color: GREY })], { after: 40, keepNext: !!en.bullets?.length }));
        for (const b of en.bullets || []) kids.push(para(richRuns(b), { after: compact ? 10 : 30, extra: { bullet: { level: 0 } } }));
      }
    }
    const doc = new D.Document({
      creator: "CV Tailor",
      styles: { default: { document: { run: { font: FONT, size: BODY } } } },
      sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: M.top, bottom: M.bottom, left: M.side, right: M.side } } }, children: kids }],
    });
    return D.Packer.toBlob(doc);
  }

  const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  $("dlDocx").onclick = async () => {
    say("dlStatus", "מכין קובץ Word...");
    try {
      const blob = await buildDocx(), name = fileBase() + ".docx";
      const a = el("a"); a.href = URL.createObjectURL(blob); a.download = name;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      say("dlStatus", "הקובץ ירד לתיקיית ההורדות: " + name);
    } catch { say("dlStatus", "יצירת קובץ ה-Word נכשלה. נסה שוב.", true); }
  };

  const canShareFiles = (() => { try { return !!navigator.canShare && navigator.canShare({ files: [new File(["x"], "t.docx", { type: DOCX_MIME })] }); } catch { return false; } })();
  $("shareDocx").hidden = !canShareFiles;
  $("shareDocx").onclick = async () => {
    say("dlStatus", "מכין קובץ Word...");
    try {
      const file = new File([await buildDocx()], fileBase() + ".docx", { type: DOCX_MIME });
      await navigator.share({ files: [file], title: fileBase() });
      say("dlStatus", "");
    } catch (e) {
      say("dlStatus", e?.name === "AbortError" ? "" : "השיתוף נכשל. אפשר להוריד את הקובץ ולשתף אותו ידנית.", e?.name !== "AbortError");
    }
  };

  const PAGE_RULES = {
    classic: "@page{size:A4;margin:14mm 15mm}",
    compact: "@page{size:A4;margin:11mm 13mm}",
    modern: "@page{size:A4;margin:12mm 0 14mm}@page:first{margin-top:0}",
  };
  $("dlPdf").onclick = () => {
    $("pageRule").textContent = "@media print{" + PAGE_RULES[tpl] + "}";
    $("printArea").replaceChildren(renderPaper(result));
    const old = document.title;
    document.title = fileBase();          // becomes the PDF file name
    say("dlStatus", "בחלון ההדפסה בחר \"שמירה כ-PDF\" כמדפסת.");
    const restore = () => { document.title = old; window.removeEventListener("afterprint", restore); };
    window.addEventListener("afterprint", restore);
    setTimeout(() => window.print(), 50);
  };

  // ---------------- offline support ----------------
  // When a new version has downloaded, offer to switch to it right away.
  if ("serviceWorker" in navigator && window.isSecureContext) {
    const showUpdate = worker => {
      $("updateBar").hidden = false;
      $("updateBtn").onclick = () => { $("updateBtn").disabled = true; worker.postMessage({ type: "SKIP_WAITING" }); };
    };
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloading) { reloading = true; location.reload(); } });
    navigator.serviceWorker.register("sw.js").then(reg => {
      if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        w?.addEventListener("statechange", () => {
          if (w.state === "installed" && navigator.serviceWorker.controller) showUpdate(w); // not on first install
        });
      });
      // An installed app often resumes from the background instead of reloading: check again then.
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
    }).catch(() => {});
  }
})();
