// Salesforceからレポート用のデータを読み取る（読み取りのみ）
//
// 読み取るもの
//   ユーザ（User）              … 氏名・部・課・チーム
//   商談分割（OpportunitySplit） … 分割担当者・％、商談の売上日・売上金額・最終利益額・ステージ・受注確度など
//   商談（レコードタイプ「目標」）… 所有者・売上日・目標売上金額・目標利益金額
//
// 返すデータの形（デモデータ src/demo.js も同じ形で返す）
//   users:   [{ id, name, dept, section, team, active }]
//   splits:  [{ oppId, oppName, accountName, salesDate, ym, ownerId, pct, amount, profit,
//               stage, level, competition, tags, salesType }]
//            amount = 商談分割の金額、profit = 商談分割の利益額、level = "受注" | "高" | "中" | "低"
//   targets: [{ oppId, ownerId, ym, amount, profit }]
window.AppSF = (function () {
  "use strict";

  function cfg() {
    return window.AppConfig;
  }

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }
  function lastDay(ym) {
    var p = ym.split("-").map(Number);
    var d = new Date(p[0], p[1], 0).getDate();
    return ym + "-" + pad2(d);
  }

  // ステージ・検索用受注確度から「受注・高・中・低」を決める。どれにもあたらないもの（失注など）は null
  function classify(stage, confidenceValue) {
    var o = cfg().opportunity;
    if (stage && (o.wonStages || []).indexOf(stage) >= 0) return "受注";
    if (stage && (o.otherStages || []).indexOf(stage) >= 0) return "その他";
    if ((o.openStages || []).length && (o.openStages || []).indexOf(stage) < 0) return null;
    var v = confidenceValue == null ? "" : String(confidenceValue);
    var map = o.confidenceValues || {};
    var levels = ["受注", "高", "中", "低"];
    for (var i = 0; i < levels.length; i++) {
      if ((map[levels[i]] || []).indexOf(v) >= 0) return levels[i];
    }
    return null;
  }

  function atOrg(dept, section, team) {
    return dept || section || team ? { dept: dept || "", section: section || "", team: team || "" } : null;
  }
  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }

  // ユーザの本部の項目を、ユーザのメタデータ（describe）で確かめて決める（推測で項目名を書かない）
  //   設定 headquartersField があればそれが実在するか確認。なければ表示ラベルが「本部」の項目を探す（1つだけのとき）
  var hqFieldPromise = null;
  function headquartersField() {
    if (hqFieldPromise) return hqFieldPromise;
    var u = cfg().user;
    var n = function (v) {
      return String(v || "").normalize("NFKC").trim();
    };
    hqFieldPromise = AppSSO.describe("User")
      .then(function (d) {
        var fields = (d && d.fields) || [];
        if (u.headquartersField) {
          var hit = fields.filter(function (f) {
            return f.name.toLowerCase() === String(u.headquartersField).toLowerCase();
          })[0];
          if (!hit) console.warn("[VISORA] ユーザに本部の項目 " + u.headquartersField + " が見つからない（または参照できない）ため、部から本部を決めます");
          return hit ? hit.name : "";
        }
        var label = n(u.headquartersLabel || "本部");
        var cands = fields.filter(function (f) {
          return n(f.label) === label && /^(string|picklist|textarea)$/.test(f.type);
        });
        if (cands.length !== 1)
          console.warn("[VISORA] 表示ラベル「" + label + "」のユーザ項目が " + cands.length + " 件のため、部から本部を決めます");
        return cands.length === 1 ? cands[0].name : "";
      })
      .catch(function () {
        hqFieldPromise = null;
        return "";
      });
    return hqFieldPromise;
  }

  function loadUsers() {
    var u = cfg().user;
    return headquartersField().then(function (hq) {
      var fields = ["Id", "Name", "IsActive", "CreatedDate"];
      [u.department, u.section, u.team, u.title, hq].forEach(function (f) {
        if (f && fields.indexOf(f) < 0) fields.push(f);
      });
      // 退職者・無効ユーザの過去実績も集計できるよう、無効ユーザも含めて取得する
      var soql = "SELECT " + fields.join(", ") + " FROM User WHERE UserType = 'Standard'";
      return AppSSO.query(soql).then(function (rows) {
        return rows.map(function (r) {
          var dept = (u.department && r[u.department]) || "";
          return {
            id: r.Id,
            name: r.Name,
            // 本部：ユーザの本部の項目の値（項目が見つからないときは、部から対応表で決める）
            honbu: hq ? r[hq] || "" : AppAgg.honbuOf(dept),
            dept: dept,
            section: (u.section && r[u.section]) || "",
            team: (u.team && r[u.team]) || "",
            title: (u.title && r[u.title]) || "",
            createdAt: String(r.CreatedDate || ""),
            active: !!r.IsActive,
          };
        });
      });
    });
  }

  function idList(ids) {
    return "(" + ids.map(AppSSO.soqlString).join(", ") + ")";
  }

  function loadSplits(fromYM, toYM, onProgress) {
    var o = cfg().opportunity;
    var t = cfg().target;
    var s = cfg().split;
    var oppFields = ["Id", "Name", "StageName", "Account.Name", o.salesDate];
    [o.confidence, o.competition, o.tags, o.salesType].forEach(function (f) {
      if (f) oppFields.push(f);
    });
    var at = s.atTheTime || {};
    var atFields = [at.department, at.section, at.team].filter(Boolean);
    var select = ["Id", "SplitOwnerId", "SplitPercentage", s.amount, s.profit].concat(atFields).concat(
      oppFields.map(function (f) {
        return "Opportunity." + f;
      })
    );
    var where = ["Opportunity." + o.salesDate + " >= " + fromYM + "-01", "Opportunity." + o.salesDate + " <= " + lastDay(toYM)];
    if ((o.actualRecordTypeIds || []).length) where.push("Opportunity.RecordTypeId IN " + idList(o.actualRecordTypeIds));
    else where.push("Opportunity.RecordTypeId != " + AppSSO.soqlString(t.recordTypeId));
    if (t.stageName) where.push("Opportunity.StageName != " + AppSSO.soqlString(t.stageName));
    if (s.onlyActiveSplitType) where.push("SplitType.IsActive = true");
    if (s.splitTypeDeveloperName) where.push("SplitType.DeveloperName = " + AppSSO.soqlString(s.splitTypeDeveloperName));
    var soql = "SELECT " + select.join(", ") + " FROM OpportunitySplit WHERE " + where.join(" AND ");
    return AppSSO.query(soql, onProgress).then(function (rows) {
      var out = [];
      var skipped = {};
      rows.forEach(function (r) {
        var opp = r.Opportunity || {};
        var conf = o.confidence ? opp[o.confidence] : null;
        var level = classify(opp.StageName, conf);
        if (!level) {
          var key = (opp.StageName || "（ステージなし）") + (o.openStages.indexOf(opp.StageName) >= 0 ? "／確度「" + (conf == null ? "空欄" : conf) + "」" : "");
          skipped[key] = (skipped[key] || 0) + 1;
          return;
        }
        var date = String(opp[o.salesDate] || "").slice(0, 10);
        out.push({
          oppId: opp.Id,
          oppName: opp.Name || "",
          accountName: (opp.Account && opp.Account.Name) || "",
          salesDate: date,
          ym: date.slice(0, 7),
          ownerId: r.SplitOwnerId,
          pct: num(r.SplitPercentage) / 100,
          amount: num(r[s.amount]),
          profit: num(r[s.profit]),
          stage: opp.StageName || "",
          level: level,
          competition: (o.competition && opp[o.competition]) || "",
          tags: o.tags && opp[o.tags] ? String(opp[o.tags]).split(";").filter(Boolean) : [],
          salesType: (o.salesType && opp[o.salesType]) || "",
          // 売上当時の所有者の部・課・チーム（空欄なら今の所属で集計する）
          org: atOrg(r[at.department], r[at.section], r[at.team]),
        });
      });
      return { splits: out, skipped: skipped };
    });
  }

  function loadTargets(fromYM, toYM) {
    var t = cfg().target;
    var dateField = t.dateField || cfg().opportunity.salesDate;
    var conds = [];
    if (t.recordTypeId) conds.push("RecordTypeId = " + AppSSO.soqlString(t.recordTypeId));
    if (t.stageName) conds.push("StageName = " + AppSSO.soqlString(t.stageName));
    var rt = "(" + conds.join(" AND ") + ")";
    var inPeriod = function (f) {
      return f + " >= " + fromYM + "-01 AND " + f + " <= " + lastDay(toYM);
    };
    // 目標の月は実績と同じ「売上日」で判定する
    var soql =
      "SELECT Id, OwnerId, " + dateField + ", " + t.salesAmount + ", " + t.profitAmount +
      " FROM Opportunity WHERE " + rt + " AND " + inPeriod(dateField);
    return AppSSO.query(soql).then(function (rows) {
      var targets = rows.map(function (r) {
        var ym = String(r[dateField] || "").slice(0, 7);
        return { oppId: r.Id, ownerId: r.OwnerId, ym: ym, amount: num(r[t.salesAmount]), profit: num(r[t.profitAmount]) };
      });
      var sum = targets.reduce(function (a, x) {
        return a + x.amount;
      }, 0);
      if (targets.length && sum) return { targets: targets, check: null };
      // 目標が0のときは、原因を調べるための件数を数える
      return Promise.all([
        AppSSO.count("SELECT COUNT() FROM Opportunity WHERE " + rt),
        AppSSO.count("SELECT COUNT() FROM Opportunity WHERE " + rt + " AND " + dateField + " = null"),
        AppSSO.count("SELECT COUNT() FROM Opportunity WHERE " + rt + " AND " + inPeriod("CloseDate")),
      ])
        .then(function (c) {
          return { total: c[0], noDate: c[1], closeDateInPeriod: c[2], inPeriod: targets.length, dateField: dateField };
        })
        .catch(function (e) {
          return { error: e.message, inPeriod: targets.length, dateField: dateField };
        })
        .then(function (check) {
          return { targets: targets, check: check };
        });
    });
  }

  // 期間（"YYYY-MM"〜"YYYY-MM"）のデータをまとめて読み込む
  function load(fromYM, toYM, onProgress) {
    return Promise.all([loadUsers(), loadSplits(fromYM, toYM, onProgress), loadTargets(fromYM, toYM)]).then(function (r) {
      return { users: r[0], splits: r[1].splits, skipped: r[1].skipped, targets: r[2].targets, targetCheck: r[2].check };
    });
  }

  // ---------------------------------------------------------------
  // 過去の写し（スナップショット）
  // targetDate（"YYYY-MM-DD"）以前で一番新しい写しを探し、その日の商談分割を返す（形は splits と同じ）
  // 写しがなければ { snapshotDate: null }
  // ---------------------------------------------------------------
  function loadSnapshot(targetDate, fromYM, toYM) {
    var s = cfg().snapshot;
    var o = cfg().opportunity;
    var q1 = "SELECT " + s.date + " FROM " + s.object + " WHERE " + s.date + " <= " + targetDate + " ORDER BY " + s.date + " DESC LIMIT 1";
    return AppSSO.query(q1).then(function (rows) {
      if (!rows.length) return { snapshotDate: null, splits: [] };
      var day = String(rows[0][s.date]).slice(0, 10);
      var base = ["Id", s.oppId, s.oppName, s.account, s.splitOwner, s.stage, s.possibility, s.salesDate, s.splitAmount, s.splitProfit, s.splitPct, s.competition];
      var orgFields = [s.ownerDept, s.ownerSection, s.ownerTeam].filter(Boolean);
      var q2 = function (fields) {
        return (
          "SELECT " + fields.join(", ") + " FROM " + s.object +
          " WHERE " + s.date + " = " + day + " AND " + s.salesDate + " >= " + fromYM + "-01 AND " + s.salesDate + " <= " + lastDay(toYM)
        );
      };
      // 写しに売上当時の所属の項目がまだ無い場合は、無しで読み直す（その場合は今の所属で集計）
      return AppSSO.query(q2(base.concat(orgFields)))
        .catch(function (e) {
          if (orgFields.length && (e.code === "INVALID_FIELD" || /INVALID_FIELD|No such column/i.test(e.message))) return AppSSO.query(q2(base));
          throw e;
        })
        .then(function (list) {
        var splits = [];
        list.forEach(function (r) {
          var level = classify(r[s.stage], r[s.possibility]);
          if (!level) return;
          var date = String(r[s.salesDate] || "").slice(0, 10);
          splits.push({
            oppId: r[s.oppId],
            oppName: r[s.oppName] || "",
            accountName: r[s.account] || "",
            salesDate: date,
            ym: date.slice(0, 7),
            ownerId: r[s.splitOwner],
            pct: num(r[s.splitPct]) / 100,
            amount: num(r[s.splitAmount]),
            profit: num(r[s.splitProfit]),
            stage: r[s.stage] || "",
            level: level,
            competition: r[s.competition] || "",
            tags: [],
            salesType: "",
            org: atOrg(r[s.ownerDept], r[s.ownerSection], r[s.ownerTeam]),
          });
        });
        return { snapshotDate: day, splits: splits };
        });
    });
  }

  return { load: load, loadUsers: loadUsers, loadSnapshot: loadSnapshot, classify: classify };
})();
