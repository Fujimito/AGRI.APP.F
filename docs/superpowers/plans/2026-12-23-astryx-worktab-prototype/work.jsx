// ═══ 試作: 作業予定・進捗確認タブ(Astryx版) ═══
// 計算・保存・手順の判定は今の WorkTab のものをそのまま使い、画面だけをここで描く
const AX = window.Astryx;
const numText = v => String(v).normalize("NFKC").replace(/[^0-9.]/g, "");
const Ic = ({ n }) => <AX.Icon icon={n} />;

function AxStep({ v, k, no, title, summary, children }) {
  const open = v.curStep === k, state = v.prepOk[k] ? "ok" : k === v.nextPrep ? "next" : "";
  return <div className={"ax-step" + (open ? " open" : "")}>
    <button type="button" id={"prep-" + k} aria-expanded={open} className="ax-step-head" onClick={() => v.setOpenStep(open ? "none" : k)}>
      <span className={"ax-no " + state} aria-hidden="true">{state === "ok" ? <Ic n="check" /> : no}</span>
      <span className="ax-step-txt"><b>{title}</b><span className="num">{summary}</span></span>
      {state === "next" && <AX.Badge variant="warning" label="次はここ" />}
      <span className="ax-chev"><Ic n="chevronDown" /></span>
    </button>
    {open && <div className="ax-step-body">{children}</div>}
  </div>;
}

function AxChemRow({ p, c }) {
  return <div className="ax-chem">
    <div className="ax-row end">
      <AX.TextInput label="薬剤名" value={c.name} placeholder="薬剤名を入力" width="100%" onChange={t => p.setDayChemName(c.id, t)} />
      <AX.IconButton label="この薬剤を外す" icon={<Ic n="close" />} variant="ghost" onClick={() => p.removeDayChem(c.id)} />
    </div>
    <div className="ax-two">
      <AX.Selector label="種類" presentation="adaptive" value={c.use || "other"} options={USES.map(u => ({ value: u.key, label: u.label }))} onChange={x => p.updateDayChem(c.id, "use", x)} />
      <AX.Selector label="剤型" presentation="adaptive" value={c.form} options={FORMS.map(f => ({ value: f.key, label: f.label }))} onChange={x => p.updateDayChem(c.id, "form", x)} />
    </div>
    <AX.TextInput label="希釈倍率(倍)" inputMode="decimal" value={String(c.ratio || "")} placeholder="例: 1000" onChange={t => p.updateDayChem(c.id, "ratio", numText(t))} />
  </div>;
}

function AxReport({ v }) {
  const { p, reportingWork: w } = v;
  const f = w ? p.resolveWork(w) : {};
  return <AX.BottomSheet isOpen={!!w} onOpenChange={o => !o && v.setReportingId(null)} purpose="form" height="hug" label="散布実績の入力">
    {w && <div className="ax-sheet">
      <h2>{w.reported ? "散布実績の修正" : "散布実績の入力"}</h2>
      <p className="ax-sub num">{f.name} ・ {f.areaA ? dispArea(f.areaA, p.areaUnitKey) + " " + areaSuffix(p.areaUnitKey) : "面積未設定"}{parseFloat(w.plannedL) > 0 ? " ・ 予定 " + fmt(w.plannedL, 2) + " L" : ""}</p>
      {v.repFlights.map((x, i) => <div key={i} className="ax-row end">
        <AX.TextInput label={(i + 1) + "回目の散布量(L)"} inputMode="decimal" width="100%" value={x} placeholder="例: 8" onChange={t => v.setFlight(i, numText(t))} />
        {v.repFlights.length > 1 && <AX.IconButton label={(i + 1) + "回目を削除"} icon={<Ic n="close" />} variant="ghost" onClick={() => v.removeFlight(i)} />}
      </div>)}
      <AX.Button label="＋ フライトを追加" onClick={v.addFlight} width="100%" />
      <div className="ax-total num">合計 <b>{fmt(v.flightSum, 2)}</b> L</div>
      <AX.TextInput label="備考(任意)" value={v.repMemo} placeholder="残液、中断の理由など" onChange={t => v.setRepMemo(t)} />
      <div className="ax-two">
        <AX.Button label="キャンセル" size="lg" width="100%" onClick={() => v.setReportingId(null)} />
        <AX.Button label="実績を保存" size="lg" width="100%" variant="primary" onClick={v.sendReport} />
      </div>
    </div>}
  </AX.BottomSheet>;
}

function AxWorkView(v) {
  const { p, dayList, prepOk } = v;
  const [ask, setAsk] = useState(false);
  const au = areaSuffix(p.areaUnitKey), vu = volSuffix(p.volUnitKey);
  const done = dayList.length - v.pendingDayList.length;
  const g = v.guide;
  const chemText = p.dayChems.map(c => (c.name || "(無名)") + (c.ratio ? " " + c.ratio + "倍" : "")).join(" ／ ");
  const rateOk = parseFloat(v.ratePerDay) > 0;
  const clean = t => t.replace(/^[☁↩]\s*/, "");
  const candidates = v.results.filter(f => !v.orderInToday(f.id));
  return <AX.InternationalizationProvider locale="ja-JP" messages={{ "ja-JP": AX.ja }}><AX.Theme theme={AX.agriTheme} mode="light"><div className="ax">
    <AxReport v={v} />
    <AX.AlertDialog isOpen={ask} onOpenChange={setAsk} title={"この日の" + dayList.length + "圃場をすべて外しますか?"} description="実績を入力済みの記録も消えます。圃場の登録は残ります。この操作は取り消せません。" actionLabel="すべて外す" cancelLabel="やめる" onAction={() => { p.removeWorks(dayList.map(w => w.id)); setAsk(false); }} />
    <AX.BottomSheet isOpen={v.pickForDay} onOpenChange={v.setPickForDay} label="登録薬剤から追加" height="hug">
      <div className="ax-sheet"><h2>登録薬剤から追加</h2>
        {p.chemMaster.length === 0 && <p className="ax-sub">登録された薬剤がありません。</p>}
        {p.chemMaster.map(m => <button key={m.name} type="button" className="ax-pick" onClick={() => { p.addDayChem(m); v.setPickForDay(false); }}><b>{m.name}</b><span>{useLabel(m.use)} ・ {formLabel(m.form)}</span></button>)}
      </div>
    </AX.BottomSheet>
    {v.agriOpen && <AgriNoteModal works={p.works} resolveWork={p.resolveWork} flash={p.flash} onCancel={() => v.setAgriOpen(false)} />}

    <AX.SegmentedControl label="表示の切り替え" layout="fill" value={v.workScreen} onChange={v.setWorkScreen}>
      <AX.SegmentedControlItem value="plan" label="本日の予定" />
      <AX.SegmentedControlItem value="field" label="作業圃場(地図)" />
    </AX.SegmentedControl>

    <AX.Card padding={4}>
      <div className="ax-stack">
        <div className="ax-date">
          <AX.IconButton label="前の日" icon={<Ic n="chevronLeft" />} onClick={() => p.setWorkDate(shiftDate(p.workDate, -1))} />
          <div><AX.DateInput label="作業日" isLabelHidden width="100%" format={d => new Intl.DateTimeFormat("ja-JP", { month: "long", day: "numeric", weekday: "short" }).format(new Date(d + "T00:00:00"))} value={p.workDate} onChange={d => d && p.setWorkDate(d)} /></div>
          <AX.IconButton label="次の日" icon={<Ic n="chevronRight" />} onClick={() => p.setWorkDate(shiftDate(p.workDate, 1))} />
          <AX.Button label="今日" isDisabled={p.workDate === today()} onClick={() => p.setWorkDate(today())} />
        </div>
        {dayList.length > 0 && <React.Fragment>
          <div className="ax-prog">
            <div className="ax-rest num">{v.sprayLeft > 0 ? <React.Fragment>あと <b>{v.sprayLeft}</b> 圃場</React.Fragment> : <b className="fin">この日は完了</b>}</div>
            <div className="ax-sub num">{done} / {dayList.length} 圃場 済み</div>
          </div>
          <AX.ProgressBar label="散布の進み具合" isLabelHidden value={done} max={dayList.length} />
          <dl className="ax-nums num">
            <div><dt>残り面積</dt><dd>{dispArea(v.restArea, p.areaUnitKey)}<small>{au}</small></dd></div>
            <div><dt>残り薬液</dt><dd>{v.sprayLeft > 0 && !(v.restLiters > 0) ? <small>未計算</small> : <React.Fragment>{dispVol(v.restLiters, p.volUnitKey)}<small>{vu}</small></React.Fragment>}</dd></div>
            <div><dt>合計面積</dt><dd>{dispArea(v.sumArea, p.areaUnitKey)}<small>{au}</small></dd></div>
          </dl>
        </React.Fragment>}
        {chemText && <div className="ax-chemline num"><span>薬剤</span>{chemText}</div>}
      </div>
    </AX.Card>

    {!(g.prep && v.prepOpen) && <AX.Banner status={g.done ? "success" : g.prep ? "warning" : "info"} title={g.text} collapsible={false}>
      {(g.acts || []).length > 0 && <div className="ax-acts">{g.acts.map(a => <AX.Button key={a[0]} label={clean(a[0])} size={a[2] ? "lg" : "md"} width="100%" variant={a[2] ? "primary" : "secondary"} isLoading={p.syncing} onClick={a[1]} />)}</div>}
    </AX.Banner>}
    {v.dupNames.length > 0 && <AX.Banner status="warning" title={"同じ圃場が2件入っています: " + v.dupNames.slice(0, 5).join("、")} description="別の端末と重なった可能性があります。地図で圃場をタップし「本日の作業から外す」で片方を外してください。" />}

    <AX.Card padding={0}>
      <button type="button" className="ax-head" aria-expanded={v.prepOpen} onClick={() => v.setPrepOpen(!v.prepOpen)}>
        <span><b>散布前の準備</b><span className="ax-sub num">4項目のうち {Object.values(prepOk).filter(Boolean).length}項目 済み</span></span>
        <span className="ax-chev"><Ic n="chevronDown" /></span>
      </button>
      {v.prepOpen && <React.Fragment>
        <AxStep v={v} k="fields" no="1" title="圃場" summary={dayList.length ? dayList.length + "圃場 ・ " + dispArea(v.sumArea, p.areaUnitKey) + " " + au : "回る圃場を選ぶ"}>
          {dayList.length > 0 && <div className="ax-stack s">
            <div className="ax-tokens">{dayList.map((w, i) => { const n = p.resolveWork(w).name || "(名前不明)"; return <AX.Token key={w.id} size="lg" color={w.reported ? "green" : "default"} label={(i + 1) + ". " + n + (w.reported ? "(済)" : "")} onRemove={w.reported ? undefined : () => p.removeWork(w.id)} />; })}</div>
          </div>}
          {p.carryOverCount > 0 && <AX.Button width="100%" label={"直近" + PROGRESS_CARRY_DAYS + "日のやり残し " + p.carryOverCount + "圃場を引き継ぐ"} onClick={p.carryOverWorks} />}
          {p.fields.length === 0 ? <p className="ax-sub">まだ圃場が登録されていません。「圃場登録・圃場一覧」タブの地図で囲んで登録してください。</p> : <React.Fragment>
            <div className="ax-two">
              {(p.areas || []).length > 0 && <AX.Selector label="地区" presentation="adaptive" value={v.activeZone || "all"} options={[{ value: "all", label: "すべて" }].concat(p.areas.map(a => ({ value: a, label: a })))} onChange={x => v.setZoneFilter(x === "all" ? "" : x)} />}
              <AX.TextInput label="圃場を探す" type="search" startIcon="search" value={v.query} placeholder="名前・作物" onChange={t => v.setQuery(t)} />
            </div>
            {v.activeZone && candidates.length > 1 && <AX.Button width="100%" label={"「" + v.activeZone + "」の" + candidates.length + "圃場をまとめて追加"} onClick={() => p.addWorks(candidates.map(f => f.id))} />}
            <ul className="ax-list">{candidates.map(f => <li key={f.id}><span><b>{f.name}</b><span className="ax-sub num">{[f.crop, f.areaA ? dispArea(f.areaA, p.areaUnitKey) + " " + au : "面積未定"].filter(Boolean).join(" ・ ")}</span></span><AX.Button label={f.name + "を追加"} onClick={() => p.addWork(f.id)}>追加</AX.Button></li>)}
              {candidates.length === 0 && <li className="ax-sub">{v.query.trim() ? "該当する圃場がありません。" : "追加できる圃場はすべて入っています。"}</li>}</ul>
          </React.Fragment>}
          {dayList.length > 0 && <React.Fragment>
            <AX.Button variant="primary" size="lg" width="100%" label="薬剤へ進む" onClick={() => v.goNext("fields")}>決定して次へ</AX.Button>
            <AX.Button variant="ghost" width="100%" label="この日の圃場をすべて外す" onClick={() => setAsk(true)} />
          </React.Fragment>}
        </AxStep>
        <AxStep v={v} k="chems" no="2" title="薬剤" summary={v.chemsReady ? p.validDayChems.map(c => c.name + " " + c.ratio + "倍").join(" ／ ") : "名前と希釈倍率を入れる"}>
          {p.dayChems.length === 0 && p.lastMix && p.lastMix.length > 0 && <AX.Button width="100%" size="lg" label="前回と同じ薬液を使う" onClick={() => p.fillDayChems(p.lastMix)} />}
          {p.dayChems.map(c => <AxChemRow key={c.id} p={p} c={c} />)}
          <div className="ax-two">
            <AX.Button width="100%" label="登録薬剤から" onClick={() => v.setPickForDay(true)} />
            <AX.Button width="100%" label="手入力で追加" onClick={() => p.addDayChem()} />
          </div>
          {v.chemsReady && <AX.Button variant="primary" size="lg" width="100%" label="決定して次へ" onClick={() => v.goNext("chems")} />}
        </AxStep>
        <AxStep v={v} k="rate" no="3" title="投下量" summary={rateOk ? v.ratePerDay + " L/10a" + (v.needsRateWarning ? "(未計算の圃場あり)" : "") : v.rateSkip === p.workDate ? "使わない" : "10aあたりの量を入れる"}>
          {dayList.length === 0 ? <p className="ax-sub">先に圃場を選んでください。</p> : <React.Fragment>
            <AX.TextInput label="投下量(L/10a)" inputMode="decimal" value={String(v.ratePerDay || "")} placeholder="例: 0.8" onChange={t => v.setRatePerDay(numText(t))} />
            {rateOk && <p className="ax-calc num">{v.rateTargets.length}圃場 {fmt(v.rateArea, 2)} a → 薬液 <b>{fmt(v.rateTotal, 2)} L</b>{v.rateSkipReported > 0 && <span>実績入力済みの{v.rateSkipReported}圃場は変わりません</span>}{v.rateSkipNoArea > 0 && <span>面積未入力の{v.rateSkipNoArea}圃場は対象外です</span>}</p>}
            <AX.Button variant="primary" size="lg" width="100%" isDisabled={!rateOk} label="面積から計算して次へ" onClick={() => { p.applyRatePerDay(v.ratePerDay); if (v.rateSkip === p.workDate) v.setRateSkip(""); v.goNext("rate"); }} />
            <AX.Button variant="ghost" width="100%" label="この日は投下量を使わない" onClick={() => { v.setRateSkip(p.workDate); v.goNext("rate"); }} />
          </React.Fragment>}
        </AxStep>
        <AxStep v={v} k="share" no="4" title="予定を共有" summary={dayList.length === 0 ? "圃場を選ぶと共有できます" : v.planPending === 0 ? "共有済み" : "未共有 " + v.planPending + "件"}>
          <p className="ax-sub">登録した圃場と薬剤を、同じチームの端末へ送ります。</p>
          <AX.Button variant="primary" size="lg" width="100%" isLoading={p.syncing} isDisabled={v.planPending === 0} label={v.planPending === 0 ? "未共有の予定はありません" : "作業予定を共有(" + v.planPending + "件)"} onClick={v.sharePlan} />
        </AxStep>
      </React.Fragment>}
    </AX.Card>

    {v.recSummary.length > 0 && <AX.Card padding={4}><div className="ax-stack s">
      <div className="ax-row between"><h2>記録者ごとの実績</h2><AX.Button size="sm" label="CSV" onClick={v.exportSummaryCSV} /></div>
      <table className="ax-table num"><thead><tr><th>記録者</th><th>圃場</th><th>面積</th><th>散布量</th></tr></thead><tbody>{v.recSummary.map(r => <tr key={r.by}><td>{r.by}</td><td>{r.fieldCount}</td><td>{dispArea(r.areaA, p.areaUnitKey)} {au}</td><td>{fmt(r.sprayedL, 2)} L</td></tr>)}</tbody></table>
    </div></AX.Card>}

    <AX.Card padding={4}><div className="ax-stack s">
      <div className="ax-row between"><h2>作業後の実績送信</h2><AX.Badge variant={v.resultPending ? "warning" : "neutral"} label={"未送信 " + v.resultPending + "件"} /></div>
      {rateOk && v.bulkTargets.length > 0 && <React.Fragment>
        <AX.Button width="100%" label={"投下量から実績を一括入力(" + v.bulkTargets.length + "圃場)"} onClick={() => p.bulkReportFromRate(v.ratePerDay)} />
        <p className="ax-sub">散布済で実散布量が空の圃場だけに入ります。手で入れた値は変わりません。</p>
      </React.Fragment>}
      <AX.Button variant={v.resultPending ? "primary" : "secondary"} size="lg" width="100%" isLoading={p.syncing} isDisabled={v.resultPending === 0} label={v.resultPending === 0 ? "送信する実績はありません" : "実績を送信(" + v.resultPending + "件)"} onClick={() => p.pushResults()} />
      <p className="ax-sub">電波のある場所で押してください。二重には登録されません。</p>
    </div></AX.Card>

    <AX.Card padding={4}><div className="ax-stack s">
      <h2>記録の書き出し</h2>
      <div className="ax-three">
        <AX.Button width="100%" label="アグリノート" isDisabled={!p.works.length} onClick={() => v.setAgriOpen(true)} />
        <AX.Button width="100%" label="CSV" isDisabled={!p.works.length} onClick={p.exportCSV} />
        <AX.Button width="100%" label="印刷" isDisabled={!v.history.length} onClick={() => window.print()} />
      </div>
    </div></AX.Card>
    {v.workScreen === "field" && <ProgressMapTab fields={p.fields} works={p.works} workDate={p.workDate} recorder={p.recorder} areaUnitKey={p.areaUnitKey} fetchProgress={p.fetchProgress} toggleDone={p.toggleDone} addWork={p.addWork} removeWork={p.removeWork} removeServerWorks={p.removeServerWorks} onReport={v.openReport} mapEngine={p.mapEngine} gmapKey={p.gmapKey} gmapId={p.gmapId} mapVector={p.mapVector} setMapVector={p.setMapVector} pullSec={p.pullSec} active={true} forceFull={true} onBack={() => v.setWorkScreen("plan")} />}
  </div></AX.Theme></AX.InternationalizationProvider>;
}

// 今の画面と試作を切り替える
function WorkTab(p) {
  const [ui, setUi] = useState(() => window.__ui || "new");
  const pick = k => { window.__ui = k; setUi(k); };
  return <React.Fragment>
    <div className="proto-bar" role="group" aria-label="試作と今の画面の切り替え"><span>見比べ</span>{[["new", "試作(Astryx)"], ["old", "今の画面"]].map(x => <button key={x[0]} type="button" aria-pressed={ui === x[0]} onClick={() => pick(x[0])}>{x[1]}</button>)}</div>
    {ui === "new" ? <WorkTabNew {...p} /> : <WorkTabOld {...p} />}
  </React.Fragment>;
}
