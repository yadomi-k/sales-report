// VISORA：Salesタブの「Construction Schedule」— 社員ごとの工事予定を、日付に沿った帯（ガントチャート）で見る
// ※ useState などは src/app.jsx で宣言したものを使う

const CS_ZOOMS = [24, 32, 40, 52, 68, 88, 120]; // 1日の幅（px）
const CS_WD = ["日", "月", "火", "水", "木", "金", "土"];
const CS_CACHE_MS = 5 * 60 * 1000; // 読み込んでから5分たったら、表示し直すときにSalesforceから読み直す

function csColor(type) {
  const t = AppConfig.schedule.types.find((x) => x.value === type);
  return t ? t.color : "#9aa3ad";
}
function csTime(e, which) {
  const d = which === "start" ? e.start : e.end;
  const day = (which === "start" ? e.startDay : e.endDay).replace(/-/g, "/");
  const wd = CS_WD[new Date((which === "start" ? e.startDay : e.endDay) + "T00:00:00Z").getUTCDay()];
  if (e.allDay) return day + "（" + wd + "） 終日";
  const t = new Date(d.getTime() + 9 * 3600 * 1000);
  return day + "（" + wd + "） " + String(t.getUTCHours()).padStart(2, "0") + ":" + String(t.getUTCMinutes()).padStart(2, "0");
}

// 予定の詳細（右から出るパネル）
function CsDetail({ item, user, users, isDemo, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const e = item.event;
  return (
    <>
      <div className="cs-panel-overlay" onClick={onClose} />
      <aside className="cs-panel" role="dialog" aria-label="予定の詳細">
        <div className="cs-panel-head">
          <span className="cs-type-chip" style={{ "--c": csColor(e.type) }}>
            {e.type}
          </span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="閉じる">
            ×
          </button>
        </div>
        <h3 className="cs-panel-title">{e.title}</h3>
        <dl className="cs-panel-list">
          <dt>件名</dt>
          <dd>{e.subject || e.title}</dd>
          <dt>関連先</dt>
          <dd>
            {e.related ? (
              !isDemo && e.relatedId ? (
                <a href={AppSSO.recordUrl(e.relatedType || "Opportunity", e.relatedId)} target="_blank" rel="noreferrer">
                  {e.related}
                </a>
              ) : (
                e.related
              )
            ) : (
              <span className="muted">（なし）</span>
            )}
          </dd>
          <dt>場所</dt>
          <dd>{e.location || <span className="muted">（未入力）</span>}</dd>
          <dt>開始</dt>
          <dd>{csTime(e, "start")}</dd>
          <dt>終了</dt>
          <dd>{csTime(e, "end")}</dd>
          <dt>担当者</dt>
          <dd>
            {user.name}
            {user.title && <span className="muted">（{user.title}）</span>}
            <div className="muted small">{[user.dept, user.section, user.team].filter(Boolean).join(" / ")}</div>
          </dd>
          <dt>登録者</dt>
          <dd>{(users.find((u) => u.id === e.ownerId) || {}).name || "（不明）"}</dd>
          {(e.attendees || []).length > 0 && (
            <>
              <dt>参加者</dt>
              <dd>
                {e.attendees
                  .map((id) => (users.find((u) => u.id === id) || {}).name)
                  .filter(Boolean)
                  .join("、")}
              </dd>
            </>
          )}

        </dl>
        {!isDemo && (
          <a className="btn sm" href={AppSSO.recordUrl("Event", e.id)} target="_blank" rel="noreferrer">
            Salesforceで開く
          </a>
        )}
      </aside>
    </>
  );
}

// 検索・絞り込み（SalesReportと同じサイドバー）
const CS_DEFAULT = () => ({ honbu: "", dept: "", section: "", team: "", owner: "", types: [], showEmpty: false });

function ScheduleSidebar({ draft, setDraft, users, onSearch, onClear, onClose, loading, dirty }) {
  const set = (patch) => setDraft(Object.assign({}, draft, patch));
  const rank = AppAgg.orgRank;
  const uniq = (a) => Array.from(new Set(a.filter(Boolean))).sort((x, y) => rank(x) - rank(y) || x.localeCompare(y, "ja"));
  const honbuOf = AppAgg.honbuOf;
  const honbus = uniq(users.map((u) => honbuOf(u.dept)));
  const inHonbu = users.filter((u) => !draft.honbu || honbuOf(u.dept) === draft.honbu);
  const depts = uniq(inHonbu.map((u) => u.dept));
  const sections = uniq(inHonbu.filter((u) => !draft.dept || u.dept === draft.dept).map((u) => u.section));
  const teams = uniq(inHonbu.filter((u) => (!draft.dept || u.dept === draft.dept) && (!draft.section || u.section === draft.section)).map((u) => AppSchedule.teamOf(u)));
  const owners = AppSchedule.sortPeople(
    inHonbu.filter((u) => (!draft.dept || u.dept === draft.dept) && (!draft.section || u.section === draft.section) && (!draft.team || AppSchedule.teamOf(u) === draft.team))
  );
  const ownerName = (id) => (users.find((u) => u.id === id) || {}).name || "";
  const types = AppConfig.schedule.types;
  const colors = {};
  types.forEach((t) => (colors[t.value] = t.color));

  return (
    <div className="sidebar-inner">
      <div className="sidebar-head">
        <div className="sidebar-title">検索・絞り込み</div>
        <button type="button" className="icon-btn sidebar-close" onClick={onClose} aria-label="検索・絞り込みを閉じる" title="検索・絞り込みを閉じる">
          <span className="sp-only">×</span>
          <span className="pc-only">«</span>
        </button>
      </div>

      <SidebarSection id="cs-org" title="部署・社員" active={draft.owner ? ownerName(draft.owner) : [draft.dept || draft.honbu, draft.section, draft.team].filter(Boolean).join(" / ")}>
        <div className="stack">
          {honbus.length > 0 && (
            <label className="mini-field">
              <span>本部</span>
              <select id="cs-honbu" value={draft.honbu} onChange={(e) => set({ honbu: e.target.value, dept: "", section: "", team: "", owner: "" })}>
                <option value="">すべて</option>
                {honbus.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
          )}
          <label className="mini-field">
            <span>部</span>
            <select id="cs-dept" value={draft.dept} onChange={(e) => set({ dept: e.target.value, section: "", team: "", owner: "" })}>
              <option value="">すべて</option>
              {depts.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
          <label className="mini-field">
            <span>課</span>
            <select id="cs-section" value={draft.section} onChange={(e) => set({ section: e.target.value, team: "", owner: "" })}>
              <option value="">すべて</option>
              {sections.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
          <label className="mini-field">
            <span>チーム</span>
            <select id="cs-team" value={draft.team} onChange={(e) => set({ team: e.target.value, owner: "" })}>
              <option value="">すべて</option>
              {teams.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
          <label className="mini-field">
            <span>社員</span>
            <select id="cs-owner" value={draft.owner} onChange={(e) => set({ owner: e.target.value })}>
              <option value="">すべて</option>
              {owners.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                  {u.title ? "（" + u.title + "）" : ""}
                </option>
              ))}
            </select>
          </label>
          <div className="sidebar-hint">製作部（第１〜第３製作部を含む）・経営管理部・クリエイティブ部・製品開発部は表示しません。</div>
        </div>
      </SidebarSection>

      <SidebarSection id="cs-type" title="予定の種類" active={draft.types.length ? draft.types.join("・") : ""}>
        <ChipChoices all={types.map((t) => t.value)} selected={draft.types} onChange={(v) => set({ types: v })} colors={colors} />
      </SidebarSection>

      <SidebarSection id="cs-display" title="表示">
        <label className="check">
          <input id="cs-empty" type="checkbox" checked={draft.showEmpty} onChange={(e) => set({ showEmpty: e.target.checked })} />
          予定のない社員も表示
        </label>
        <div className="sidebar-hint">本部・部・課・チーム・社員を選んだときに、予定のない社員の行も出します。</div>
      </SidebarSection>

      <div className="sidebar-foot">
        {dirty && <div className="sidebar-dirty">条件が変更されています</div>}
        <button type="button" className="btn primary block" onClick={onSearch} disabled={loading}>
          この条件で検索
        </button>
        <button type="button" className="link-btn" onClick={onClear} disabled={loading}>
          条件をクリア
        </button>
      </div>
    </div>
  );
}

function SchedulePage({ mode, active }) {
  const isDemo = mode === "demo";
  const today = AppSchedule.todayJST();
  const [view, setView] = useState(() => readPref("salesreport_cs_view", "month"));
  const [anchor, setAnchor] = useState(today);
  const [zoom, setZoom] = useState(() => readPref("salesreport_cs_zoom", 2));
  const [cache, setCache] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState(CS_DEFAULT);
  const [applied, setApplied] = useState(CS_DEFAULT);
  const [sidebarClosed, setSidebarClosed] = useState(() => !!readPref(SIDEBAR_PREF, false));
  const [panelOpen, setPanelOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  // 帯には件名を出す（商談名・会場は、押したときの詳細に出す）
  const barName = (e) => e.title;
  const boardRef = useRef(null);

  const range = AppSchedule.rangeOf(view, anchor);
  const key = range.from + "|" + range.to;
  const entry = cache[key];

  const load = (force) => {
    const e = cache[key];
    if (!force && e && Date.now() - e.at < CS_CACHE_MS) return;
    setLoading(true);
    setError("");
    AppSchedule.load(range.from, range.to, mode)
      .then((d) => setCache((c) => Object.assign({}, c, { [key]: { data: d, at: Date.now() } })))
      .catch((err) => setError(err.message || String(err)))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    if (active) load(false);
  }, [active, key]);

  // 今日の列が見えるように、横スクロールを合わせる
  const dayW = view === "week" ? Math.max(CS_ZOOMS[zoom] * 2.5, 110) : CS_ZOOMS[zoom];
  useEffect(() => {
    const el = boardRef.current;
    if (!el || !entry || today < range.from || today > range.to) return;
    const idx = Math.round((new Date(today + "T00:00:00Z") - new Date(range.from + "T00:00:00Z")) / 86400000);
    el.scrollLeft = Math.max(0, idx * dayW - dayW * 3);
  }, [entry && entry.at, view]);

  const r = useMemo(
    () =>
      entry
        ? AppSchedule.build(entry.data, {
            from: range.from,
            to: range.to,
            types: applied.types,
            dept: applied.dept,
            section: applied.section,
            team: applied.team,
            honbu: applied.honbu,
            owner: applied.owner,
            showEmpty: applied.showEmpty,
          })
        : null,
    [entry, applied]
  );

  // 部署・社員の選択肢（有効なユーザのうち、表示しない部を除く）
  const people = entry ? entry.data.users.filter((u) => u.active && u.dept && !AppSchedule.isExcluded(u)) : [];

  const dirty = JSON.stringify(applied) !== JSON.stringify(draft);
  const isDesktop = () => window.matchMedia && window.matchMedia("(min-width: 860px)").matches;
  const toggleSidebar = () => {
    if (isDesktop()) {
      setSidebarClosed(!sidebarClosed);
      writePref(SIDEBAR_PREF, !sidebarClosed);
    } else setPanelOpen(true);
  };
  const runSearch = (f) => {
    setApplied(f);
    if (!isDesktop()) setPanelOpen(false);
  };

  // 結果の上に出す、今の検索条件
  const chips = [];
  if (applied.owner) chips.push((people.find((u) => u.id === applied.owner) || {}).name || "社員を指定");
  else if (applied.honbu || applied.dept || applied.section || applied.team) chips.push([applied.dept || applied.honbu, applied.section, applied.team].filter(Boolean).join(" / "));
  if (applied.types.length) {
    const all = AppConfig.schedule.types.map((t) => t.value);
    const off = all.filter((t) => applied.types.indexOf(t) < 0);
    chips.push(applied.types.length <= 2 ? applied.types.join("・") : off.join("・") + "を除く");
  }
  if (applied.showEmpty && (applied.honbu || applied.dept || applied.section || applied.team || applied.owner)) chips.push("予定のない社員も表示");

  const setZoomTo = (z) => {
    const v = Math.max(0, Math.min(CS_ZOOMS.length - 1, z));
    setZoom(v);
    writePref("salesreport_cs_zoom", v);
  };
  const changeView = (v) => {
    setView(v);
    writePref("salesreport_cs_view", v);
  };
  const label =
    view === "week"
      ? range.from.replace(/-/g, "/") + " 〜 " + range.to.slice(5).replace(/-/g, "/")
      : Number(range.from.slice(0, 4)) + "年" + Number(range.from.slice(5, 7)) + "月";
  const isCurrent = today >= range.from && today <= range.to;

  const LANE = 30;
  // 名前と役職・チームの2行が切れない高さ
  const CS_ROW_MIN = 48;
  // 社員名の欄の幅（スマートフォンでは狭く）
  const NAME_W = window.matchMedia && window.matchMedia("(max-width: 600px)").matches ? 116 : 200;
  const width = NAME_W + (r ? r.days.length : 0) * dayW;

  return (
    <div className="page" hidden={!active}>
      <div className={"layout" + (sidebarClosed ? " sidebar-closed" : "")}>
        <aside className={"sidebar" + (panelOpen ? " open" : "")} aria-label="検索・絞り込み">
          <ScheduleSidebar
            draft={draft}
            setDraft={setDraft}
            users={people}
            loading={loading}
            dirty={dirty}
            onSearch={() => runSearch(draft)}
            onClear={() => setDraft(CS_DEFAULT())}
            onClose={() => (isDesktop() ? toggleSidebar() : setPanelOpen(false))}
          />
        </aside>
        {panelOpen && <div className="sidebar-overlay" onClick={() => setPanelOpen(false)} />}

      <main className="main cs-main">
        <div className="filter-bar">
          <button type="button" className={"btn sm filter-btn" + (!sidebarClosed ? " pc-open" : "")} onClick={toggleSidebar}>
            <SearchIcon />
            <span className="sp-only">検索・絞り込み</span>
            <span className="pc-only">{sidebarClosed ? "検索・絞り込みを開く" : "検索・絞り込みを閉じる"}</span>
          </button>
          <div className="conds">
            {chips.map((c, i) => (
              <span key={i} className="cond">
                {c}
              </span>
            ))}
          </div>
          {r && <span className="count">社員 {r.people}人／予定 {r.eventCount}件</span>}
        </div>

        <div className="cs-toolbar">
          <div className="cs-tool-group">
            <button type="button" className="btn sm" onClick={() => setZoomTo(zoom - 1)} disabled={zoom === 0} aria-label="縮小" title="縮小">
              −
            </button>
            <button type="button" className="btn sm" onClick={() => setZoomTo(zoom + 1)} disabled={zoom === CS_ZOOMS.length - 1} aria-label="拡大" title="拡大">
              ＋
            </button>
          </div>
          <div className="cs-tool-group">
            <button type="button" className="btn sm" onClick={() => setAnchor(AppSchedule.shift(view, anchor, -1))} aria-label={view === "week" ? "前の週" : "前の月"}>
              ‹
            </button>
            <button type="button" className={"btn sm" + (isCurrent ? " cs-on" : "")} onClick={() => setAnchor(today)}>
              {view === "week" ? "今週" : "今月"}
            </button>
            <button type="button" className="btn sm" onClick={() => setAnchor(AppSchedule.shift(view, anchor, 1))} aria-label={view === "week" ? "次の週" : "次の月"}>
              ›
            </button>
          </div>
          <div className="cs-label">{label}</div>
          <div className="seg" role="group" aria-label="表示期間">
            {[
              ["month", "月"],
              ["week", "週"],
            ].map(([k, l]) => (
              <button key={k} className={view === k ? "on" : ""} aria-pressed={view === k} onClick={() => changeView(k)}>
                {l}
              </button>
            ))}
          </div>
          <div className="spacer" />
          <button type="button" className="btn sm" onClick={() => load(true)} disabled={loading} title="Salesforceから最新の予定を読み直します">
            {loading ? "読み込み中…" : "最新に更新"}
          </button>
        </div>

        <div className="cs-legend" aria-label="凡例">
          {AppConfig.schedule.types.map((t) => (
            <span key={t.value} className={"cs-legend-item" + (applied.types.length && applied.types.indexOf(t.value) < 0 ? " off" : "")} style={{ "--c": t.color }}>
              <i />
              {t.value}
              {r && <span className="cs-legend-count">{r.counts[t.value] || 0}</span>}
            </span>
          ))}
          {entry && <span className="cs-summary muted">{new Date(entry.at).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })} 時点</span>}
        </div>

        {error && <div className="alert error">予定を読み込めませんでした。{error}</div>}
        {loading && !entry && <div className="alert info">Salesforceから工事予定を読み込んでいます…</div>}
        {r && r.unknownOwners > 0 && <div className="alert info small">所有者がユーザ以外（公開カレンダーなど）の予定が {r.unknownOwners} 件あります。</div>}

        {r && (
          <div className="cs-board" ref={boardRef}>
            <div className="cs-grid" style={{ width: width + "px", "--day": dayW + "px", "--name": NAME_W + "px" }}>
              {/* 見出し：左上は「社員」、右は日付 */}
              <div className="cs-head">
                <div className="cs-corner">社員</div>
                <div className="cs-days">
                  {r.days.map((d) => (
                    <div
                      key={d.day}
                      className={"cs-day" + (d.wd === 0 || d.wd === 6 ? " we" : "") + (d.wd === 6 ? " sat" : "") + (d.wd === 0 || d.holiday ? " sun" : "") + (d.holiday ? " hol" : "") + (d.day === today ? " today" : "")}
                      title={d.holiday ? d.holiday : undefined}
                    >
                      {(d.d === 1 || d.day === r.days[0].day) && <span className="cs-month">{d.m}月</span>}
                      <span className="cs-dnum">{d.d}</span>
                      <span className="cs-wd">{CS_WD[d.wd]}</span>
                      {d.holiday && dayW >= 40 && <span className="cs-hol">{d.holiday}</span>}
                    </div>
                  ))}
                </div>
              </div>

              <div className="cs-body">
                {/* 土日・祝日・今日の縦の帯 */}
                <div className="cs-cols" aria-hidden="true">
                  {r.days.map((d, i) =>
                    d.wd === 0 || d.wd === 6 || d.holiday || d.day === today ? (
                      <div key={d.day} className={"cs-col" + (d.day === today ? " today" : d.holiday || d.wd === 0 ? " hol" : " we")} style={{ left: NAME_W + i * dayW + "px" }} />
                    ) : null
                  )}
                </div>

                {r.groups.length === 0 && <div className="cs-empty">この期間・条件の工事予定はありません。</div>}
                {r.groups.map((g) => (
                  <React.Fragment key={g.label}>
                    <div className="cs-group">
                      <span>{g.label}</span>
                      <span className="muted small">{g.rows.length}人</span>
                    </div>
                    {g.rows.map((row) => (
                      <div key={row.user.id} className="cs-row" style={{ height: Math.max(row.lanes * LANE + 10, CS_ROW_MIN) + "px" }}>
                        <div className="cs-name">
                          <span className="cs-name-main">{row.user.name}</span>
                          <span className="cs-name-sub">{[row.user.title, AppSchedule.teamOf(row.user)].filter(Boolean).join("・")}</span>
                        </div>
                        <div className="cs-track">
                          {row.items.map((it) => (
                            <button
                              key={it.event.id}
                              type="button"
                              className={"cs-bar" + (it.clipStart ? " clip-s" : "") + (it.clipEnd ? " clip-e" : "")}
                              style={{ "--c": csColor(it.event.type), left: it.col * dayW + 2 + "px", width: it.span * dayW - 4 + "px", top: it.lane * LANE + 5 + "px" }}
                              title={it.event.type + "：" + it.event.title + (it.event.related ? "\n関連先：" + it.event.related : "") + (it.event.location ? "\n場所：" + it.event.location : "")}
                              onClick={() => setDetail({ item: it, user: row.user })}
                            >
                              {barName(it.event)}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </React.Fragment>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>
      </div>
      {detail && <CsDetail item={detail.item} user={detail.user} users={entry ? entry.data.users : []} isDemo={isDemo} onClose={() => setDetail(null)} />}
    </div>
  );
}
