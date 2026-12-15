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
function CsDetail({ item, user, isDemo, onClose }) {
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

function SchedulePage({ mode, active }) {
  const isDemo = mode === "demo";
  const today = AppSchedule.todayJST();
  const [view, setView] = useState(() => readPref("salesreport_cs_view", "month"));
  const [anchor, setAnchor] = useState(today);
  const [zoom, setZoom] = useState(() => readPref("salesreport_cs_zoom", 2));
  const [cache, setCache] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [types, setTypes] = useState([]); // 空 = すべて
  const [org, setOrg] = useState({ dept: "", section: "", team: "" });
  const [q, setQ] = useState("");
  const [showEmpty, setShowEmpty] = useState(false);
  const [detail, setDetail] = useState(null);
  // 帯に出す名前：subject（件名）| related（関連先＝商談名。空なら件名）
  const [nameMode, setNameMode] = useState(() => readPref("salesreport_cs_name", "subject"));
  const barName = (e) => (nameMode === "related" && e.related ? e.related : e.title);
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
    () => (entry ? AppSchedule.build(entry.data, { from: range.from, to: range.to, types, dept: org.dept, section: org.section, team: org.team, q: q.trim(), showEmpty }) : null),
    [entry, types, org, q, showEmpty]
  );

  // 部署の選択肢（予定がある人と、有効なユーザから）
  const people = entry ? entry.data.users.filter((u) => u.active && u.dept) : [];
  const uniq = (a) => Array.from(new Set(a.filter(Boolean))).sort((x, y) => AppAgg.orgRank(x) - AppAgg.orgRank(y) || x.localeCompare(y, "ja"));
  const depts = uniq(people.map((u) => u.dept));
  const sections = uniq(people.filter((u) => !org.dept || u.dept === org.dept).map((u) => u.section));
  const teams = uniq(people.filter((u) => (!org.dept || u.dept === org.dept) && (!org.section || u.section === org.section)).map((u) => u.team));

  const allTypes = AppConfig.schedule.types.map((t) => t.value);
  const toggleType = (t) => setTypes(toggleIn(types, allTypes, t));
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
  // 社員名の欄の幅（スマートフォンでは狭く）
  const NAME_W = window.matchMedia && window.matchMedia("(max-width: 600px)").matches ? 116 : 200;
  const width = NAME_W + (r ? r.days.length : 0) * dayW;

  return (
    <div className="page" hidden={!active}>
      <main className="main cs-main">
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
          <div className="seg" role="group" aria-label="帯に出す名前">
            {[
              ["subject", "件名"],
              ["related", "商談名"],
            ].map(([k, l]) => (
              <button
                key={k}
                className={nameMode === k ? "on" : ""}
                aria-pressed={nameMode === k}
                title={k === "related" ? "帯に関連先（商談名）を表示します。関連先がない予定は件名を表示します" : "帯に行動の件名を表示します"}
                onClick={() => {
                  setNameMode(k);
                  writePref("salesreport_cs_name", k);
                }}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="cs-tool-group cs-filters">
            <select id="cs-dept" aria-label="部" value={org.dept} onChange={(e) => setOrg({ dept: e.target.value, section: "", team: "" })}>
              <option value="">部：すべて</option>
              {depts.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
            <select id="cs-section" aria-label="課" value={org.section} onChange={(e) => setOrg(Object.assign({}, org, { section: e.target.value, team: "" }))}>
              <option value="">課：すべて</option>
              {sections.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
            <select id="cs-team" aria-label="チーム" value={org.team} onChange={(e) => setOrg(Object.assign({}, org, { team: e.target.value }))}>
              <option value="">チーム：すべて</option>
              {teams.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
            <label className="check" title="部・課・チームを選んだときに、予定のない社員も行を出します">
              <input id="cs-empty" type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} />
              予定のない社員も表示
            </label>
          </div>
          <div className="spacer" />
          <button type="button" className="btn sm" onClick={() => load(true)} disabled={loading} title="Salesforceから最新の予定を読み直します">
            {loading ? "読み込み中…" : "最新に更新"}
          </button>
        </div>

        <div className="cs-legend" aria-label="凡例（押すと、その種類だけ表示／解除）">
          {AppConfig.schedule.types.map((t) => {
            const on = !types.length || types.indexOf(t.value) >= 0;
            return (
              <button key={t.value} type="button" className={"cs-legend-item" + (on ? "" : " off")} aria-pressed={on} onClick={() => toggleType(t.value)} style={{ "--c": t.color }}>
                <i />
                {t.value}
                {r && <span className="cs-legend-count">{r.counts[t.value] || 0}</span>}
              </button>
            );
          })}
          {r && (
            <span className="cs-summary">
              社員 {r.people}人／予定 {r.eventCount}件{entry && <span className="muted">　{new Date(entry.at).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })} 時点</span>}
            </span>
          )}
        </div>

        {error && <div className="alert error">予定を読み込めませんでした。{error}</div>}
        {loading && !entry && <div className="alert info">Salesforceから工事予定を読み込んでいます…</div>}
        {r && r.unknownOwners > 0 && <div className="alert info small">所有者がユーザ以外（公開カレンダーなど）の予定が {r.unknownOwners} 件あります。</div>}

        {r && (
          <div className="cs-board" ref={boardRef}>
            <div className="cs-grid" style={{ width: width + "px", "--day": dayW + "px", "--name": NAME_W + "px" }}>
              {/* 見出し：左上は社員の検索、右は日付 */}
              <div className="cs-head">
                <div className="cs-corner">
                  <input id="cs-search" type="search" placeholder="社員名で検索" value={q} onChange={(e) => setQ(e.target.value)} aria-label="社員名で検索" />
                </div>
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
                      <div key={row.user.id} className="cs-row" style={{ height: row.lanes * LANE + 10 + "px" }}>
                        <div className="cs-name">
                          <span className="cs-name-main">{row.user.name}</span>
                          <span className="cs-name-sub">{[row.user.title, row.user.team].filter(Boolean).join("・")}</span>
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
      {detail && <CsDetail item={detail.item} user={detail.user} isDemo={isDemo} onClose={() => setDetail(null)} />}
    </div>
  );
}
