/**
 * 公開前の確認。数字は返さず、項目ごとの合否（true/false）だけを返す。
 * 認証なしで呼べるため、結果を60秒キャッシュして連打を防ぐ。
 */
const HEALTH_CACHE_KEY = 'health_result';
const HEALTH_SALES_MONTH = '2612';

function health_check(name, fn) {
  try {
    return fn() === true;
  } catch (e) {
    console.error('health ' + name + ': ' + (e && e.message ? e.message : e));
    return false;
  }
}

function health_run() {
  var cache = CacheService.getScriptCache();
  var cached = cache.get(HEALTH_CACHE_KEY);
  if (cached) return JSON.parse(cached);

  // 確認と印付けをロックの中で行い、同時に呼ばれても1回だけ実行する
  var lock = LockService.getScriptLock();
  var busy = !lock.tryLock(1000);
  if (!busy) {
    busy = !!cache.get(HEALTH_CACHE_KEY + '_busy');
    if (!busy) cache.put(HEALTH_CACHE_KEY + '_busy', '1', 60);
    lock.releaseLock(); // 中で呼ぶ関数もロックを使うので先に外す
  }
  if (busy) throw api_error('rate_limited', '確認中です。1分後にもう一度お試しください');

  // 初回の準備（何度呼んでも同じ結果になる）
  health_check('setup_auth', function() { auth_ensureSetup(); return true; });
  health_check('setup_reminder', function() { reminder_ensureTrigger(); return true; });

  var mail = { totalsMatch: false, noErrors: false };
  health_check('mail', function() { mail = mail_healthCheck(); return true; });

  var result = {
    authScopes: health_check('authScopes', function() { authorizeDashboard(); return true; }),
    allowlist: health_check('allowlist', function() { return auth_healthAllowlist(); }),
    mailTotals: mail.totalsMatch === true,
    mailNoErrors: mail.noErrors === true,
    salesTotals: health_check('salesTotals', function() { return sales_healthCheck(HEALTH_SALES_MONTH); }),
    projects: health_check('projects', function() { return projects_healthCheck(); }),
    ga4: health_check('ga4', function() { return getDataDailySummary().length >= 1; }),
    reminder: health_check('reminder', function() { return reminder_triggerCount() === 1; })
  };
  cache.put(HEALTH_CACHE_KEY, JSON.stringify(result), 60);
  cache.remove(HEALTH_CACHE_KEY + '_busy');
  return result;
}
