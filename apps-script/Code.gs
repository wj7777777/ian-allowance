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

    if (req.action === 'give') {
      let amount, memo;
      if (req.missionId) {
        const m = missions.filter(function (x) { return x.id === req.missionId; })[0];
        if (!m) return out({ok: false, error: 'mission'});
        amount = Number(m.reward);
        memo = '할머니 미션: ' + m.title;
      } else {
        amount = Math.floor(Number(req.amount));
        memo = String(req.memo || '').trim().slice(0, 60) || '할머니가 주신 용돈';
      }
      if (!(amount > 0 && amount <= MAX_AMOUNT)) return out({ok: false, error: 'amount'});
      const now = Date.now();
      data.transactions.push({
        id: 'tg' + now.toString(36) + Math.random().toString(36).slice(2, 6),
        date: Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd'),
        type: 'IN', amount: amount, category: '할머니 용돈', memo: memo,
        by: 'grandma', at: now, updatedAt: now
      });
      file.setContent(JSON.stringify(data));
    }

    const recent = data.transactions
      .filter(function (t) { return t.by === 'grandma' && !t.deleted; })
      .sort(function (a, b) { return (b.at || b.updatedAt || 0) - (a.at || a.updatedAt || 0); })
      .slice(0, 5)
      .map(function (t) { return {date: t.date, amount: t.amount, memo: t.memo}; });
    return out({
      ok: true,
      missions: missions.map(function (m) { return {id: m.id, title: m.title, reward: m.reward}; }),
      recent: recent,
      view: viewOf(data)   // 할머니가 보기만 하는 이안이 통장·미션·도감
    });
  } finally {
    lock.releaseLock();
  }
}

// 할머니께 보여 드릴 읽기 전용 요약 (고칠 수 없음)
function viewOf(data) {
  const live = (data.transactions || []).filter(function (t) { return !t.deleted; });
  let tin = 0, tout = 0;
  live.forEach(function (t) { if (t.type === 'IN') tin += Number(t.amount) || 0; else tout += Number(t.amount) || 0; });
  const ledger = live.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.id < b.id ? 1 : -1); })
    .slice(0, 30).map(function (t) { return {date: t.date, type: t.type, amount: t.amount, category: t.category, memo: t.memo || ''}; });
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
