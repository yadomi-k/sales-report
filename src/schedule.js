// Construction Schedule（工事予定スケジュール）のデータ
//
// データの元：Salesforceの「行動」（Event）
//   ・活動（Activity）は 行動（Event）とToDo（Task）の共通の親。活動の独自項目「公開方法リスト」
//     （Publication_method_list__c）は、行動にも同じ名前で現れる
//   ・取得条件：行動のレコードタイプ = 0126F000001YbKoQAK、かつ 公開方法リスト が 現場設営・現場撤去・現場立会・私用外出・休暇 のどれか
//   ・読み込む前に、行動の項目定義（describe）で、項目とレコードタイプがあることを確かめる（推測で読まない）
//   ・担当者は行動の所有者（OwnerId）。共有した予定は、参加者ごとの子の行動（IsChild）として各参加者の行に出る
//   ・読み取りだけ。Salesforceのデータは変更しない
//
// 返すデータの形（デモも同じ）
//   users:  Salesタブと同じユーザ一覧
//   events: [{ id, title, type, location, ownerId, start（Date）, end（Date）, allDay, startDay, endDay（"YYYY-MM-DD"、日本時間）, related }]
window.AppSchedule = (function () {
  "use strict";

  function cfg() {
    return window.AppConfig.schedule;
  }
  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }
  function ymd(y, m, d) {
    return y + "-" + pad2(m) + "-" + pad2(d);
  }
  // 日本時間の "YYYY-MM-DD"
  function dayJST(date) {
    var d = new Date(date.getTime() + 9 * 3600 * 1000);
    return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  function addDays(day, n) {
    var d = new Date(day + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  function daysBetween(a, b) {
    return Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 86400000);
  }
  function weekday(day) {
    return new Date(day + "T00:00:00Z").getUTCDay(); // 0=日
  }
  function todayJST() {
    return dayJST(new Date());
  }

  // ---------------------------------------------------------------
  // 日本の祝日（内閣府の祝日法に基づいて計算。2019年以降）
  // ---------------------------------------------------------------
  var holidayCache = {};
  function nthMonday(y, m, n) {
    var first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    var day = 1 + ((8 - first) % 7) + (n - 1) * 7;
    return ymd(y, m, day);
  }
  function equinox(y, spring) {
    // 春分日・秋分日の近似式（1980〜2099年）
    var base = spring ? 20.8431 : 23.2488;
    return Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
  }
  function holidaysOf(y) {
    if (holidayCache[y]) return holidayCache[y];
    var h = {};
    var add = function (day, name) {
      h[day] = name;
    };
    add(ymd(y, 1, 1), "元日");
    add(nthMonday(y, 1, 2), "成人の日");
    add(ymd(y, 2, 11), "建国記念の日");
    if (y >= 2020) add(ymd(y, 2, 23), "天皇誕生日");
    add(ymd(y, 3, equinox(y, true)), "春分の日");
    add(ymd(y, 4, 29), "昭和の日");
    add(ymd(y, 5, 3), "憲法記念日");
    add(ymd(y, 5, 4), "みどりの日");
    add(ymd(y, 5, 5), "こどもの日");
    // 東京オリンピック・パラリンピックの特例（2020・2021年）
    if (y === 2020) {
      add("2020-07-23", "海の日");
      add("2020-07-24", "スポーツの日");
      add("2020-08-10", "山の日");
    } else if (y === 2021) {
      add("2021-07-22", "海の日");
      add("2021-07-23", "スポーツの日");
      add("2021-08-08", "山の日");
    } else {
      add(nthMonday(y, 7, 3), "海の日");
      add(ymd(y, 8, 11), "山の日");
      add(nthMonday(y, 10, 2), y >= 2020 ? "スポーツの日" : "体育の日");
    }
    add(nthMonday(y, 9, 3), "敬老の日");
    add(ymd(y, 9, equinox(y, false)), "秋分の日");
    add(ymd(y, 11, 3), "文化の日");
    add(ymd(y, 11, 23), "勤労感謝の日");
    if (y === 2019) {
      add("2019-04-30", "国民の休日");
      add("2019-05-01", "天皇の即位の日");
      add("2019-05-02", "国民の休日");
      add("2019-10-22", "即位礼正殿の儀の行われる日");
    }
    // 振替休日：祝日が日曜日なら、その後の最初の祝日でない日
    Object.keys(h)
      .sort()
      .forEach(function (day) {
        if (weekday(day) !== 0) return;
        var next = addDays(day, 1);
        while (h[next]) next = addDays(next, 1);
        h[next] = "振替休日";
      });
    // 国民の休日：前後が祝日の平日（例：敬老の日と秋分の日の間）
    Object.keys(h)
      .sort()
      .forEach(function (day) {
        var mid = addDays(day, 1);
        if (!h[mid] && h[addDays(day, 2)] && weekday(mid) !== 0) h[mid] = "国民の休日";
      });
    holidayCache[y] = h;
    return h;
  }
  function holidayName(day) {
    return holidaysOf(Number(day.slice(0, 4)))[day] || "";
  }

  // ---------------------------------------------------------------
  // Salesforceから読む
  // ---------------------------------------------------------------
  // 行動の項目定義を確かめる（公開方法リストの項目・選択肢、レコードタイプ）
  var checked = null;
  function checkMetadata() {
    if (checked) return checked;
    var c = cfg();
    checked = AppSSO.describe(c.object).then(function (d) {
      var fields = (d && d.fields) || [];
      var byName = {};
      fields.forEach(function (f) {
        byName[f.name] = f;
      });
      var problems = [];
      var tf = byName[c.typeField];
      if (!tf) problems.push("行動（Event）に公開方法リストの項目（" + c.typeField + "）がないか、参照する権限がありません。");
      else {
        var values = (tf.picklistValues || []).map(function (p) {
          return p.value;
        });
        var missing = c.types
          .map(function (t) {
            return t.value;
          })
          .filter(function (v) {
            return values.length && values.indexOf(v) < 0;
          });
        if (missing.length) problems.push("公開方法リストに次の選択肢が見つかりません：" + missing.join("、"));
      }
      var rts = ((d && d.recordTypeInfos) || []).map(function (r) {
        return String(r.recordTypeId || "").slice(0, 15);
      });
      if (rts.length && rts.indexOf(String(c.recordTypeId).slice(0, 15)) < 0)
        problems.push("行動（Event）にレコードタイプ " + c.recordTypeId + " が見つからないか、参照する権限がありません。");
      [c.titleField, c.locationField].forEach(function (f) {
        if (f && f.indexOf(".") < 0 && !byName[f]) problems.push("行動（Event）に項目 " + f + " がありません。");
      });
      return { ok: !problems.length, problems: problems, hasIsChild: !!byName.IsChild };
    });
    checked.catch(function () {
      checked = null; // 失敗したら次回やり直す
    });
    return checked;
  }

  // fromDay〜toDay（"YYYY-MM-DD"）に重なる予定を読む
  function load(fromDay, toDay, mode) {
    if (mode === "demo") return demoLoad(fromDay, toDay);
    var c = cfg();
    return checkMetadata().then(function (meta) {
      if (!meta.ok) {
        var e = new Error(meta.problems.join(" "));
        e.metadata = true;
        throw e;
      }
      var fields = ["Id", "Subject", "Location", "StartDateTime", "EndDateTime", "IsAllDayEvent", "ActivityDate", "OwnerId", "WhatId", "What.Type", "What.Name", c.typeField];
      if (c.titleField && fields.indexOf(c.titleField) < 0) fields.push(c.titleField);
      if (c.locationField && fields.indexOf(c.locationField) < 0) fields.push(c.locationField);
      var values = c.types.map(function (t) {
        return AppSSO.soqlString(t.value);
      });
      // 予定が期間に1日でも重なれば読む（開始 ≦ 期間の終わり、かつ 終了 ≧ 期間の始まり）
      var soql =
        "SELECT " + fields.join(", ") + " FROM " + c.object +
        " WHERE RecordTypeId = " + AppSSO.soqlString(c.recordTypeId) +
        " AND " + c.typeField + " IN (" + values.join(", ") + ")" +
        " AND StartDateTime <= " + toDay + "T23:59:59+09:00" +
        " AND EndDateTime >= " + fromDay + "T00:00:00+09:00" +
        // 招待した予定は参加者ごとに子の行動ができることがあるので、親の予定だけを読み、参加者は EventRelation から求める
        (meta.hasIsChild ? " AND IsChild = false" : "") +
        " ORDER BY StartDateTime";
      return Promise.all([AppSF.loadUsers(), AppSSO.query(soql)]).then(function (r) {
        return loadAttendees(r[1]).then(function (att) {
          return [r[0], r[1], att];
        });
      }).then(function (r) {
        var get = function (rec, path) {
          return path.split(".").reduce(function (o, k) {
            return o == null ? o : o[k];
          }, rec);
        };
        return {
          users: cleanUsers(r[0]),
          events: r[1].map(function (x) {
            var start = new Date(x.StartDateTime);
            var end = new Date(x.EndDateTime || x.StartDateTime);
            var allDay = !!x.IsAllDayEvent;
            // 終日の予定は、日付が世界標準時の0時で保存されるので、その日付をそのまま使う
            var startDay = allDay ? String(x.StartDateTime).slice(0, 10) : dayJST(start);
            var endDay = allDay ? String(x.EndDateTime || x.StartDateTime).slice(0, 10) : dayJST(new Date(end.getTime() - 1));
            if (endDay < startDay) endDay = startDay;
            return {
              id: x.Id,
              title: get(x, c.titleField) || x.Subject || "（件名なし）",
              type: x[c.typeField] || "",
              location: get(x, c.locationField) || "",
              ownerId: x.OwnerId,
              start: start,
              end: end,
              allDay: allDay,
              startDay: startDay,
              endDay: endDay,
              subject: x.Subject || "",
              related: (x.What && x.What.Name) || "",
              relatedId: x.WhatId || "",
              relatedType: (x.What && x.What.Type) || "",
              attendees: r[2][x.Id] || [],
            };
          }),
        };
      });
    });
  }

  // 予定の参加者（招待されたユーザ）を EventRelation から読む。辞退した人は除く
  // 返す形：{ 行動ID: [ユーザID, ...] }
  function loadAttendees(events) {
    var ids = events.map(function (e) {
      return e.Id;
    });
    var out = {};
    if (!ids.length) return Promise.resolve(out);
    var chunks = [];
    for (var i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150)); // URLが長くなりすぎないよう分けて読む
    return Promise.all(
      chunks.map(function (list) {
        var soql = "SELECT EventId, RelationId, Status FROM EventRelation WHERE EventId IN (" + list.map(AppSSO.soqlString).join(", ") + ")";
        return AppSSO.query(soql);
      })
    )
      .then(function (res) {
        var owners = {};
        events.forEach(function (e) {
          owners[e.Id] = e.OwnerId;
        });
        res.forEach(function (rows) {
          rows.forEach(function (x) {
            var rid = String(x.RelationId || "");
            // ユーザ（IDが005で始まる）だけ。登録者本人と、辞退した人は除く
            if (rid.slice(0, 3) !== "005" || rid === owners[x.EventId] || x.Status === "Declined") return;
            var l = out[x.EventId] || (out[x.EventId] = []);
            if (l.indexOf(rid) < 0) l.push(rid);
          });
        });
        return out;
      })
      .catch(function () {
        return out; // 参加者を読めなくても、登録者の行には表示する
      });
  }

  // ---------------------------------------------------------------
  // デモデータ
  // ---------------------------------------------------------------
  var demoCache = {};
  function demoLoad(fromDay, toDay) {
    return AppDemo.loadUsers().then(function (users) {
      var key = fromDay.slice(0, 7);
      if (!demoCache[key]) demoCache[key] = demoBuild(users, fromDay, toDay);
      return { users: cleanUsers(users), events: demoCache[key] };
    });
  }
  function demoBuild(users, fromDay, toDay) {
    var seed = Number(fromDay.replace(/-/g, "")) % 100003;
    var rnd = function () {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    var EVENTS = ["サンプル産業展2026", "デモ技術フェア", "架空モーターショー", "見本ギフトショー", "テスト建築展", "例示フードショー", "検証ITウィーク", "参考ライフスタイル展", "模擬アート展", "架空観光博"];
    var PLACES = ["東展示場 Aホール", "西展示場 2ホール", "国際会議場 1F", "中央コンベンション", "南ホール B", "臨海イベント広場"];
    var types = cfg().types.map(function (t) {
      return t.value;
    });
    var weights = [0.32, 0.26, 0.2, 0.1, 0.12];
    var pickType = function () {
      var x = rnd(), a = 0;
      for (var i = 0; i < types.length; i++) {
        a += weights[i] || 0;
        if (x < a) return types[i];
      }
      return types[0];
    };
    var span = daysBetween(fromDay, toDay) + 1;
    var out = [];
    var n = 0;
    users.slice(0, 34).forEach(function (u, ui) {
      var count = 1 + Math.floor(rnd() * 5);
      for (var k = 0; k < count; k++) {
        n++;
        var type = pickType();
        var s = addDays(fromDay, Math.floor(rnd() * span) - 2);
        var len = type === "私用外出" ? 1 : type === "休暇" ? 1 + Math.floor(rnd() * 2) : 1 + Math.floor(rnd() * 4);
        var e = addDays(s, len - 1);
        var allDay = type === "休暇" || rnd() < 0.3;
        var hs = 8 + Math.floor(rnd() * 4);
        var ev = EVENTS[Math.floor(rnd() * EVENTS.length)];
        out.push({
          id: "EVT" + n,
          title: type === "休暇" ? "休暇" : type === "私用外出" ? "私用外出" : ev + " " + type.replace("現場", ""),
          type: type,
          location: type === "休暇" || type === "私用外出" ? "" : PLACES[Math.floor(rnd() * PLACES.length)],
          ownerId: u.id,
          start: new Date(s + "T" + (allDay ? "00:00" : pad2(hs) + ":00") + ":00+09:00"),
          end: new Date(e + "T" + (allDay ? "23:59" : pad2(hs + 4 + Math.floor(rnd() * 6)) + ":00") + ":00+09:00"),
          allDay: allDay,
          startDay: s,
          endDay: e,
          subject: type === "休暇" ? "休暇" : type === "私用外出" ? "私用外出" : ev + " " + type.replace("現場", ""),
          related: type === "休暇" || type === "私用外出" ? "" : "【" + ev + "】" + PLACES[Math.floor(rnd() * PLACES.length)] + " 出展ブース 設計・施工一式",
          // デモ：現場の予定の一部は、ほかの社員も参加者として招待されている
          attendees: /現場/.test(type) && rnd() < 0.3 ? [users[(ui + 3) % 34].id, users[(ui + 9) % 34].id] : [],
        });
      }
    });
    return out;
  }

  // 表示しない部（製作部・経営管理部・クリエイティブ部）の社員か
  var nfkc = function (v) {
    return String(v || "").normalize("NFKC").trim();
  };
  function isExcluded(u) {
    var ex = (AppConfig.schedule.excludeDepts || []).map(nfkc);
    var d = nfkc(u && u.dept);
    if (
      d &&
      ex.some(function (x) {
        return x && d.indexOf(x) >= 0;
      })
    )
      return true;
    if (!u) return false;
    // 本部・部・課の指定（schedule.excludeOrgs）
    var path = [honbuOfUser(u), u.dept, u.section].map(nfkc);
    var key = path.filter(Boolean).join("/");
    return (AppConfig.schedule.excludeOrgs || []).some(function (x) {
      var parts = String(x).split("/").map(nfkc).filter(Boolean);
      if (!parts.length) return false;
      if (parts.length === 1) return path.indexOf(parts[0]) >= 0;
      var p = parts.join("/");
      return key === p || key.indexOf(p + "/") === 0;
    });
  }
  // 所属・役職が「無所属」などの値は空欄にする（画面のどこにも「無所属」と出さない）
  function cleanUsers(users) {
    var none = (AppConfig.schedule.noTeamValues || []).map(nfkc);
    var fix = function (v) {
      return none.indexOf(nfkc(v)) >= 0 ? "" : v;
    };
    return (users || []).map(function (u) {
      if (!u) return u;
      var c = Object.assign({}, u, { honbu: fix(honbuOfUser(u)), dept: fix(u.dept), section: fix(u.section), team: fix(u.team), title: fix(u.title) });
      return c;
    });
  }
  // 本部：ユーザの本部の項目（読み込み時に honbu に入る）。ない場合（デモなど）は部から決める
  function honbuOfUser(u) {
    if (!u) return "";
    return u.honbu !== undefined ? u.honbu || "" : AppAgg.honbuOf(u.dept);
  }
  function teamOf(u) {
    var t = nfkc(u && u.team);
    var none = (AppConfig.schedule.noTeamValues || []).map(nfkc);
    return !t || none.indexOf(t) >= 0 ? "" : t;
  }
  var byTitle = function (a, b) {
    return (
      titleRank(a.title) - titleRank(b.title) ||
      String(a.createdAt || "9999").localeCompare(String(b.createdAt || "9999")) ||
      String(a.name || "").localeCompare(String(b.name || ""), "ja")
    );
  };
  // 本部・部・課の名前の順：設定（user.headquarters / targetDepts）に書いた順 → 番号の順（第１ < 第２ < 第１０）
  //   空欄（本部・部・課なし）は最後
  // 本部・部・課の名前が、見出しの並び順（schedule.groupOrder）で最初に出てくる位置
  function nameRank(name) {
    var order = AppConfig.schedule.groupOrder || [];
    for (var i = 0; i < order.length; i++) {
      if (String(order[i]).split("/").map(nfkc).indexOf(name) >= 0) return i;
    }
    return order.length;
  }
  function orgCompare(x, y) {
    var a = nfkc(x), b = nfkc(y);
    if (!a || !b) return (a ? 0 : 1) - (b ? 0 : 1);
    return nameRank(a) - nameRank(b) || AppAgg.orgRank(a) - AppAgg.orgRank(b) || a.localeCompare(b, "ja", { numeric: true });
  }
  // 見出し（本部 / 部 / 課）の並び順：設定 schedule.groupOrder の順。ないものは後ろ
  function groupKey(u) {
    return [honbuOfUser(u), u.dept, u.section]
      .map(nfkc)
      .filter(Boolean)
      .join("/");
  }
  function groupRank(u) {
    var order = (AppConfig.schedule.groupOrder || []).map(function (g) {
      return String(g)
        .split("/")
        .map(nfkc)
        .filter(Boolean)
        .join("/");
    });
    var i = order.indexOf(groupKey(u));
    return i < 0 ? order.length : i;
  }
  // 見出しの順 → 本部 → 部 → 課 → （チームに属さない人を役職順）→ チームごとに役職順
  //   チームの順は、チームの中でいちばん上の役職の人で比べる（同じならその人の作成日、チーム名）
  function sortPeople(users) {
    var lead = {};
    users.forEach(function (u) {
      var k = u.dept + "|" + u.section + "|" + teamOf(u);
      if (!lead[k] || byTitle(u, lead[k]) < 0) lead[k] = u;
    });
    return users.slice().sort(function (a, b) {
      var ta = teamOf(a), tb = teamOf(b);
      var la = lead[a.dept + "|" + a.section + "|" + ta], lb = lead[b.dept + "|" + b.section + "|" + tb];
      return (
        groupRank(a) - groupRank(b) ||
        orgCompare(honbuOfUser(a), honbuOfUser(b)) ||
        orgCompare(a.dept, b.dept) ||
        orgCompare(a.section, b.section) ||
        (ta ? 1 : 0) - (tb ? 1 : 0) ||
        (ta !== tb ? byTitle(la, lb) || ta.localeCompare(tb, "ja") : 0) ||
        byTitle(a, b)
      );
    });
  }
  // 役職の並び順（空欄 = 一般。名前に含む役職があればその位置。どれにもあたらなければ最後）
  function titleRank(title) {
    var order = (AppConfig.schedule.titleOrder || []).map(nfkc);
    var t = nfkc(title) || "一般";
    var i = order.indexOf(t);
    if (i >= 0) return i;
    for (var k = 0; k < order.length; k++) if (t.indexOf(order[k]) >= 0) return k;
    return order.length;
  }

  // ---------------------------------------------------------------
  // 画面用にまとめる
  // f: { from, to, honbu, dept, section, team, owner（ユーザID）, types[]（空=すべて）, q（名前）, showEmpty }
  // ---------------------------------------------------------------
  function build(data, f) {
    var days = [];
    for (var d = f.from; d <= f.to; d = addDays(d, 1)) days.push(d);
    var byId = {};
    data.users.forEach(function (u) {
      byId[u.id] = u;
    });
    var typeOk = function (t) {
      return !f.types || !f.types.length || f.types.indexOf(t) >= 0;
    };
    var orgOk = function (u) {
      if (isExcluded(u)) return false;
      if (f.owner && u.id !== f.owner) return false;
      if (f.honbu && honbuOfUser(u) !== f.honbu) return false;
      if (f.dept && u.dept !== f.dept) return false;
      if (f.section && u.section !== f.section) return false;
      if (f.team && teamOf(u) !== f.team) return false;
      if (f.q && String(u.name || "").indexOf(f.q) < 0) return false;
      return true;
    };
    var rows = {};
    var unknown = 0;
    data.events.forEach(function (e) {
      if (e.endDay < f.from || e.startDay > f.to || !typeOk(e.type)) return;
      var u = byId[e.ownerId];
      if (!u) {
        unknown++;
        u = { id: e.ownerId, name: "（ユーザ以外の所有者）", dept: "", section: "", team: "", title: "" };
      }
      // 登録者と、参加者（招待されたユーザ）それぞれの行に、同じ予定を出す
      [u].concat(
        (e.attendees || []).map(function (id) {
          return byId[id];
        }).filter(Boolean)
      ).forEach(function (person) {
        if (!orgOk(person)) return;
        var row = rows[person.id] || (rows[person.id] = { user: person, events: [] });
        if (row.events.indexOf(e) < 0) row.events.push(e);
      });
    });
    // 予定がない社員も表示する（日程調整で空いている人を見られるように。初期表示でオン）
    //   有効なユーザのうち、本部か部が入っている人（システム用のユーザなどは出さない）
    if (f.showEmpty) {
      data.users.forEach(function (u) {
        if (u.active && (honbuOfUser(u) || u.dept) && orgOk(u) && !rows[u.id]) rows[u.id] = { user: u, events: [] };
      });
    }
    // 重なる予定は段を分ける（同じ人の予定が重なっても、それぞれ見えるように）
    var list = Object.keys(rows).map(function (k) {
      var row = rows[k];
      row.events.sort(function (a, b) {
        return a.startDay < b.startDay ? -1 : a.startDay > b.startDay ? 1 : a.start - b.start;
      });
      var laneEnds = [];
      row.items = row.events.map(function (e) {
        var s = e.startDay < f.from ? f.from : e.startDay;
        var en = e.endDay > f.to ? f.to : e.endDay;
        var lane = 0;
        while (laneEnds[lane] && laneEnds[lane] >= s) lane++;
        laneEnds[lane] = en;
        return { event: e, col: daysBetween(f.from, s), span: daysBetween(s, en) + 1, lane: lane, clipStart: e.startDay < f.from, clipEnd: e.endDay > f.to };
      });
      row.lanes = Math.max(1, laneEnds.length);
      return row;
    });
    // 部 → 課 → チームに属さない人（役職順）→ チームごと（役職順）で並べ、「本部 / 部 / 課」ごとにまとめる
    var order = sortPeople(
      list.map(function (row) {
        return row.user;
      })
    );
    var pos = {};
    order.forEach(function (u, i) {
      pos[u.id] = i;
    });
    list.sort(function (a, b) {
      return pos[a.user.id] - pos[b.user.id];
    });
    var groups = [];
    list.forEach(function (row) {
      var label = [honbuOfUser(row.user), row.user.dept, row.user.section].filter(Boolean).join(" / ") || "（部署未設定）";
      var last = groups[groups.length - 1];
      if (!last || last.label !== label) groups.push((last = { label: label, rows: [] }));
      last.rows.push(row);
    });
    // 件数は、参加者の行にも出た予定を1件と数える
    var counts = {};
    var seen = {};
    list.forEach(function (row) {
      row.events.forEach(function (e) {
        if (seen[e.id]) return;
        seen[e.id] = 1;
        counts[e.type] = (counts[e.type] || 0) + 1;
      });
    });
    return {
      days: days.map(function (day) {
        return { day: day, d: Number(day.slice(8)), m: Number(day.slice(5, 7)), wd: weekday(day), holiday: holidayName(day) };
      }),
      groups: groups,
      people: list.length,
      eventCount: Object.keys(seen).length,
      counts: counts,
      unknownOwners: unknown,
    };
  }

  // 表示する期間：月（その月の1日〜末日）／週（月曜〜日曜）
  function rangeOf(view, anchor) {
    if (view === "week") {
      var mon = addDays(anchor, -((weekday(anchor) + 6) % 7));
      return { from: mon, to: addDays(mon, 6) };
    }
    var y = Number(anchor.slice(0, 4));
    var m = Number(anchor.slice(5, 7));
    var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { from: ymd(y, m, 1), to: ymd(y, m, last) };
  }
  function shift(view, anchor, n) {
    if (view === "week") return addDays(anchor, 7 * n);
    var y = Number(anchor.slice(0, 4));
    var m = Number(anchor.slice(5, 7)) - 1 + n;
    var yy = y + Math.floor(m / 12);
    var mm = ((m % 12) + 12) % 12;
    return ymd(yy, mm + 1, 1);
  }

  return {
    load: load,
    build: build,
    isExcluded: isExcluded,
    sortPeople: sortPeople,
    orgCompare: orgCompare,
    teamOf: teamOf,
    honbuOf: honbuOfUser,
    cleanUsers: cleanUsers,
    titleRank: titleRank,
    rangeOf: rangeOf,
    shift: shift,
    todayJST: todayJST,
    holidayName: holidayName,
    holidaysOf: holidaysOf,
    checkMetadata: checkMetadata,
    addDays: addDays,
  };
})();
