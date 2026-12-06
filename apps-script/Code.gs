/**
 * 이안이 은행 - 할머니 페이지용 중계 스크립트 (Google Apps Script)
 *
 * 할머니는 구글 로그인 없이 grandma.html에서 암호만 넣고 "용돈 주기"를 누릅니다.
 * 이 스크립트가 대표 계정 권한으로 가족 폴더의 ian_bank_data.json에 기록을 더합니다.
 * 암호와 폴더 ID는 아래 setup()으로 "스크립트 속성"에만 저장되고, 공개된 페이지 코드에는 들어가지 않습니다.
 *
 * 설정 방법
 * 1. 대표 계정으로 script.google.com → 새 프로젝트 → 이 파일 내용을 Code.gs에 붙여넣기
 * 2. setup() 안의 암호와 폴더 ID를 바꾸고, 위 메뉴에서 setup을 선택해 실행 (권한 허용)
 *    → 실행이 끝나면 setup() 안의 암호는 지워도 됩니다 (이미 저장됨)
 * 3. 배포 → 새 배포 → 유형: 웹 앱, 실행 계정: 나, 액세스 권한: 모든 사용자 → 배포
 * 4. 나온 웹 앱 주소(…/exec)를 이안이 은행 앱의 엄마·아빠 설정 → 할머니 페이지에 붙여넣기
 */

const DATA_NAME = 'ian_bank_data.json';
const MAX_AMOUNT = 1000000;

function setup() {
  PropertiesService.getScriptProperties().setProperties({
    PASSWORD: '여기에-할머니-암호',
    FOLDER_ID: '여기에-가족-폴더-ID'
  });
}

function doGet() {
  return out({ok: true, service: 'ian-bank-grandma'});
}

function doPost(e) {
  const props = PropertiesService.getScriptProperties();
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out({ok: false, error: 'bad'}); }

  // 암호를 계속 틀리면 1시간 동안 잠금
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('fails') || 0);
  if (fails >= 10) return out({ok: false, error: 'locked'});
  if (!props.getProperty('PASSWORD') || String(req.pw || '') !== props.getProperty('PASSWORD')) {
    cache.put('fails', String(fails + 1), 3600);
    return out({ok: false, error: 'pw'});
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const it = DriveApp.getFolderById(props.getProperty('FOLDER_ID')).getFilesByName(DATA_NAME);
    if (!it.hasNext()) return out({ok: false, error: 'nodata'});
    const file = it.next();
    const data = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
    data.transactions = data.transactions || [];
    const missions = (data.gmissions || []).filter(function (m) { return !m.deleted; });
    const presets = (data.gpresets || []).filter(function (x) { return !x.deleted; });

    const today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
    let bonusGiven = 0;
    if (req.action === 'give') {
      let amount, memo, m = null;
      if (req.missionId) {
        m = missions.filter(function (x) { return x.id === req.missionId; })[0];
        if (!m) return out({ok: false, error: 'mission'});
        if (periodOf(m, today) && givenIn(data, m, today)) return out({ok: false, error: 'done'});
        amount = Number(m.reward);
        memo = '할머니 미션: ' + m.title;
      } else if (req.presetId) {
        const pr = presets.filter(function (x) { return x.id === req.presetId; })[0];
        if (!pr) return out({ok: false, error: 'preset'});
        amount = Number(pr.amount);
        memo = String(req.memo || '').trim().slice(0, 60) || pr.label;
      } else {
        amount = Math.floor(Number(req.amount));
        memo = String(req.memo || '').trim().slice(0, 60) || '할머니가 주신 용돈';
      }
      if (!(amount > 0 && amount <= MAX_AMOUNT)) return out({ok: false, error: 'amount'});
      const now = Date.now(), base = 'tg' + now.toString(36) + Math.random().toString(36).slice(2, 6);
      data.transactions.push({
        id: base + 'a', date: today, type: 'IN', amount: amount, category: '할머니 용돈', memo: memo, pending: true,
        by: 'grandma', gmId: m ? m.id : undefined, gPeriod: m ? periodOf(m, today) : undefined, at: now, updatedAt: now
      });
      // 매일 미션: N일 연속마다 보너스
      if (m && m.repeat === 'daily' && m.streakDays > 0 && m.streakBonus > 0) {
        const n = streakOf(data, m.id, today);
        if (n > 0 && n % m.streakDays === 0) {
          bonusGiven = Number(m.streakBonus);
          data.transactions.push({
            id: base + 'b', date: today, type: 'IN', amount: bonusGiven, category: '연속 보너스', pending: true,
            memo: '할머니 미션: ' + m.title + ' ' + n + '일 연속', by: 'grandma', gmId: m.id, bonus: true, at: now + 1, updatedAt: now + 1
          });
        }
      }
      file.setContent(JSON.stringify(data));
    }

    const recent = data.transactions
      .filter(function (t) { return t.by === 'grandma' && !t.deleted; })
      .sort(function (a, b) { return (b.at || b.updatedAt || 0) - (a.at || a.updatedAt || 0); })
      .slice(0, 5)
      .map(function (t) { return {date: t.date, amount: t.amount, memo: t.memo, pending: !!t.pending}; });
    // 할머니가 누르셨지만 아직 입금 확인 전인 돈
    const owedList = data.transactions.filter(function (t) { return t.pending && !t.deleted; })
      .map(function (t) { return {date: t.date, amount: t.amount, memo: t.memo}; });
    return out({
      ok: true,
      missions: missions.map(function (m) {
        return {id: m.id, title: m.title, reward: m.reward, repeat: m.repeat || 'any', streakDays: m.streakDays || 0, streakBonus: m.streakBonus || 0,
          done: !!(periodOf(m, today) && givenIn(data, m, today)),
          streak: m.repeat === 'daily' ? (streakOf(data, m.id, today) || streakOf(data, m.id, addDays(today, -1))) : 0};
      }),
      presets: presets.map(function (x) { return {id: x.id, label: x.label, amount: x.amount}; }),
      recent: recent,
      owed: owedList.reduce(function (x, t) { return x + Number(t.amount); }, 0),
      owedList: owedList,
      bonusGiven: bonusGiven,
      view: viewOf(data)   // 할머니가 보기만 하는 이안이 통장·미션·도감
    });
  } finally {
    lock.releaseLock();
  }
}

// 반복: daily=하루 한 번, weekly=주 한 번(월요일 시작), once=한 번만, any(기본)=언제든
function periodOf(m, today) {
  if (m.repeat === 'daily') return today;
  if (m.repeat === 'weekly') return weekKey(today);
  if (m.repeat === 'once') return 'once';
  return '';
}
function givenIn(data, m, today) {
  const p = periodOf(m, today);
  return (data.transactions || []).some(function (t) { return t.gmId === m.id && !t.bonus && !t.deleted && t.gPeriod === p; });
}
function streakOf(data, mid, end) {
  const days = {};
  (data.transactions || []).forEach(function (t) { if (t.gmId === mid && !t.bonus && !t.deleted) days[t.date] = true; });
  let n = 0, d = end;
  while (days[d]) { n++; d = addDays(d, -1); }
  return n;
}
function addDays(s, n) {
  const p = s.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}
function weekKey(s) {
  const p = s.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
}

// 할머니께 보여 드릴 읽기 전용 요약 (고칠 수 없음)
function viewOf(data) {
  const live = (data.transactions || []).filter(function (t) { return !t.deleted; });
  let tin = 0, tout = 0;
  live.filter(function (t) { return !t.pending; }).forEach(function (t) { if (t.type === 'IN') tin += Number(t.amount) || 0; else tout += Number(t.amount) || 0; });
  const ledger = live.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.id < b.id ? 1 : -1); })
    .slice(0, 30).map(function (t) { return {date: t.date, type: t.type, amount: t.amount, category: t.category, memo: t.memo || '', pending: !!t.pending}; });
  const missions = (data.missions || []).filter(function (m) { return !m.deleted; })
    .map(function (m) { return {title: m.title, reward: m.reward, repeat: m.repeat}; });
  const fx = (data.fx || []).filter(function (i) { return !i.deleted && i.qty > 0; })
    .map(function (i) { return {code: i.code, kind: i.kind, denom: i.denom, qty: i.qty, story: i.story || ''}; });
  const gifts = (data.gifts || []).filter(function (g) { return !g.deleted && g.qty > 0; })
    .map(function (g) { return {brand: g.brand, face: g.face, qty: g.qty}; });
  return {balance: tin - tout, totalIn: tin, totalOut: tout, ledger: ledger, missions: missions, fx: fx, gifts: gifts};
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
