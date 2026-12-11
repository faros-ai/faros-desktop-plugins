const params = new URLSearchParams(location.search);
const cap = params.get("cap");
const preview = params.get("preview") === "1";
const api = (path) => `${path}?cap=${encodeURIComponent(cap || "")}`;
let state = { sessions: [], selectedSessionId: null, error: null, fetchedAt: null };

const elements = {
  summary: document.querySelector("#summary"),
  status: document.querySelector("#status"),
  lumiCopy: document.querySelector("#lumi-copy"),
  sessions: document.querySelector("#sessions"),
  sessionCount: document.querySelector("#session-count"),
  inputTotal: document.querySelector("#input-total"),
  outputTotal: document.querySelector("#output-total"),
  updated: document.querySelector("#updated"),
  selection: document.querySelector("#selection"),
  selectedTitle: document.querySelector("#selected-title"),
  refresh: document.querySelector("#refresh"),
  openFaros: document.querySelector("#open-faros"),
};

function formatTokens(value) {
  return new Intl.NumberFormat(undefined, { notation: value >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(value);
}

function render(next) {
  const focusedSessionId = document.activeElement?.classList?.contains("session")
    ? document.activeElement.dataset.sessionId
    : null;
  state = next;
  const selected = state.sessions.find((item) => item.id === state.selectedSessionId);
  const input = state.sessions.reduce((sum, item) => sum + item.inputTokens, 0);
  const output = state.sessions.reduce((sum, item) => sum + item.outputTokens, 0);

  elements.summary.textContent = state.error ? "Local telemetry is temporarily unavailable." : "A shared view of the Copilot work Faros has observed.";
  elements.status.hidden = !state.error;
  elements.status.textContent = state.error || "";
  elements.lumiCopy.textContent = state.error
    ? "I lost the local signal. Check that faros-agent is running."
    : selected
      ? "Focus shared. I’ll keep the handoff to Faros close."
      : state.sessions.length
        ? `${state.sessions.length} Copilot ${state.sessions.length === 1 ? "session" : "sessions"} in view. Pick one to share focus.`
        : "Quiet for now. I’ll keep watch for a Copilot session.";
  elements.sessionCount.textContent = state.sessions.length;
  elements.inputTotal.textContent = formatTokens(input);
  elements.outputTotal.textContent = formatTokens(output);
  elements.updated.textContent = state.fetchedAt ? `Updated ${new Date(state.fetchedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "";
  elements.selection.hidden = !selected;
  elements.selectedTitle.textContent = selected?.title || "";

  elements.sessions.replaceChildren();
  if (!state.sessions.length && !state.error) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.innerHTML = "<strong>No Copilot sessions yet</strong><span>Start a Copilot session and Faros will surface it here.</span>";
    elements.sessions.append(empty);
    return;
  }

  for (const session of state.sessions) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.sessionId = session.id;
    button.className = `session${session.id === state.selectedSessionId ? " selected" : ""}`;
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(session.id === state.selectedSessionId));
    button.innerHTML = `
      <span class="session-mark" aria-hidden="true"></span>
      <span class="session-copy">
        <strong></strong>
        <span class="project"></span>
      </span>
      <span class="usage"><strong>${formatTokens(session.inputTokens + session.outputTokens)}</strong><span>tokens</span></span>`;
    button.querySelector(".session-copy strong").textContent = session.title;
    button.querySelector(".project").textContent = session.project || session.kind;
    button.addEventListener("click", () => post("/api/select", { id: session.id }));
    elements.sessions.append(button);
  }

  if (focusedSessionId) {
    const focusedRow = [...elements.sessions.querySelectorAll(".session")]
      .find((button) => button.dataset.sessionId === focusedSessionId);
    focusedRow?.focus({ preventScroll: true });
  }
}

async function post(path, body = {}) {
  try {
    const response = await fetch(api(path), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Request failed");
    if (result.sessions) render(result);
  } catch (error) {
    elements.status.hidden = false;
    elements.status.textContent = error.message;
  }
}

elements.refresh.addEventListener("click", async () => {
  elements.refresh.classList.add("spinning");
  await post("/api/refresh");
  elements.refresh.classList.remove("spinning");
});
elements.openFaros.addEventListener("click", () => post("/api/open", { id: state.selectedSessionId }));

if (preview) {
  render({
    selectedSessionId: "5af71bc8736c158da07618bff1334d4e",
    fetchedAt: new Date().toISOString(),
    error: null,
    sessions: [
      { id: "current", title: "Design a Faros Canvas integration", project: "/Users/byron/Sources/faros-desktop", kind: "parent", inputTokens: 18420, outputTokens: 3410 },
      { id: "5af71bc8736c158da07618bff1334d4e", title: "Explore Codebase Structure", project: null, kind: "parent", inputTokens: 15, outputTokens: 2212 },
      { id: "review", title: "Review session collection changes", project: "/Users/byron/Sources/faros-agent", kind: "parent", inputTokens: 8620, outputTokens: 1550 },
    ],
  });
} else {
  fetch(api("/api/state")).then((response) => response.json()).then(render);
  const events = new EventSource(api("/events"));
  events.addEventListener("state", (event) => render(JSON.parse(event.data)));
}
