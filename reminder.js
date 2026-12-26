/**
 * 開発案件の週次リマインド（毎週水曜9時台）。
 * 売上やメルマガの数字は書かない。
 */
const reminder_HANDLER = 'reminder_send';
const reminder_URL = 'https://analytics.tokyoflower.jp/#projects';
const reminder_SOON_DAYS = 7;
const reminder_STALE_MAX = 5;
const reminder_LIST_MAX = 20;

function reminder_triggers() {
  return ScriptApp.getProjectTriggers().filter(function (t) {
    return t.getHandlerFunction() === reminder_HANDLER;
  });
}

function reminder_triggerCount() {
  return reminder_triggers().length;
}

/** 同じ関数のトリガーが無いときだけ作る。他のトリガーには触れない */
function reminder_ensureTrigger() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (reminder_triggers().length > 0) return;
    ScriptApp.newTrigger(reminder_HANDLER)
      .timeBased()
      .onWeekDay(ScriptApp.WeekDay.WEDNESDAY)
      .atHour(9)
      .inTimezone('Asia/Tokyo')
      .create();
  } finally {
    lock.releaseLock();
  }
}

/** 対象がなければ null */
function reminder_build(projects, today) {
  const open = projects.filter(function (p) { return p.status !== '完了' && p.status !== '中止'; });
  const byDay = function (key) {
    return function (a, b) { return projects_dayNumber(a[key]) - projects_dayNumber(b[key]); };
  };
  const dueIn = function (from, to) {
    return open.filter(function (p) {
      const due = projects_dayNumber(p.due);
      return due !== null && due - today >= from && due - today <= to;
    }).sort(byDay('due'));
  };
  const overdue = dueIn(-Infinity, -1);
  const soon = dueIn(0, reminder_SOON_DAYS);
  const stale = projects.filter(function (p) { return projects_isStale(p, today); }).sort(byDay('last'));
  const unknown = projects.filter(function (p) { return p.status === '要確認'; }).length;
  if (!overdue.length && !soon.length && !stale.length && !unknown) return null;

  const lines = ['開発案件の今週の状況です。', ''];
  const section = function (title, list, key, label, max) {
    if (!list.length) return;
    lines.push('■ ' + title + '（' + list.length + '件）');
    list.slice(0, max).forEach(function (p) {
      lines.push('・' + p.id + ' ' + p.name.replace(/\s+/g, ' ') + '（' + label + ' ' + p[key] + '）');
    });
    if (list.length > max) lines.push('  ほか ' + (list.length - max) + '件');
    lines.push('');
  };
  section('期限切れ', overdue, 'due', '期限', reminder_LIST_MAX);
  section('7日以内に期限', soon, 'due', '期限', reminder_LIST_MAX);
  section('止まっている案件', stale, 'last', '最終確認', reminder_STALE_MAX);
  if (unknown) lines.push('■ 要確認：' + unknown + '件', '');
  lines.push('ダッシュボード：' + reminder_URL);
  return { subject: '【開発案件】今週のリマインド', body: lines.join('\n') };
}

/** トリガー本体。宛先は1人ずつ送る */
function reminder_send() {
  const mail = reminder_build(projects_get({}, null).projects, projects_today());
  if (!mail) return;
  let failed = 0;
  auth_listUsersWithTab('projects').forEach(function (user) {
    try {
      MailApp.sendEmail(user.email, mail.subject, mail.body);
    } catch (e) {
      failed += 1;
    }
  });
  if (failed) console.error('reminder: 送信に失敗した宛先 ' + failed + '件');
}
