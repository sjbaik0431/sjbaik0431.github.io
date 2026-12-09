/* Parse spreadsheets away from the UI. Worker lifetime is limited by the caller. */
importScripts('vendor/xlsx-0.20.3.min.js');
let workbook;

function sheetInfo(name) {
  const sheet = workbook.Sheets[name];
  if (!sheet?.['!ref']) throw Error('빈 시트입니다.');
  const bounds = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
  if (bounds.e.r >= 10000 || bounds.e.c >= 200) throw Error('사용 영역이 10,000행 또는 200열을 초과합니다. 필요한 범위를 별도 시트로 저장하세요.');
  return {sheet,bounds};
}

function value(sheet,row,column) {
  const cell = sheet[XLSX.utils.encode_cell({r:row,c:column})];
  if (!cell) return '';
  if (cell.t === 'e' || (cell.f && (cell.v == null || cell.t === 'z'))) return {invalid:true};
  return ['s','n','str'].includes(cell.t) ? (cell.v ?? '') : '';
}

const headerKey = value => String(value).normalize('NFKC').toLowerCase().replace(/[\s_-]/g,'');
const codes = new Set(['자재코드','품목코드','부품코드','품번','자재번호','code','itemcode','sku']);
const names = new Set(['품명','품목명','자재명','부품명','품목','자재','item','material','name']);
const quantities = new Set(['수량','출고수량','요청수량','필요수량','출고량','qty','quantity']);

function describe(name) {
  const {sheet,bounds} = sheetInfo(name);
  let suggestion;
  const preview = [];
  for (let row=bounds.s.r; row<=Math.min(bounds.e.r,bounds.s.r+59); row++) {
    const record = Array.from({length:bounds.e.c+1},(_,column)=>value(sheet,row,column));
    if (preview.length < 12) preview.push({row:row+1,record});
    if (suggestion) continue;
    const keys = record.map(headerKey);
    const positions = aliases => keys.flatMap((key,index)=>aliases.has(key)?[index]:[]);
    const code=positions(codes), name=positions(names), qty=positions(quantities);
    const item = code.length ? code : name;
    if (item.length === 1 && qty.length === 1 && item[0] !== qty[0]) {
      suggestion = {first:row+2,item:item[0],qty:qty[0],headers:record};
    }
  }
  return {preview,suggestion,first:bounds.s.r+1,last:bounds.e.r+1,
    columns:Array.from({length:bounds.e.c+1},(_,i)=>XLSX.utils.encode_col(i))};
}

function extract(name, {first,last,item,qty}) {
  const {sheet,bounds} = sheetInfo(name);
  if (![first,last,item,qty].every(Number.isInteger) || first < 1 || last < first || last > bounds.e.r+1 ||
      item < 0 || qty < 0 || item === qty || item > bounds.e.c || qty > bounds.e.c) {
    throw Error('품목 열·수량 열과 시작·끝 행을 확인하세요.');
  }
  const rows = [];
  for (let row=first-1;row<last;row++) {
    const part=value(sheet,row,item), count=value(sheet,row,qty);
    if (part !== '' || count !== '') rows.push({row:row+1,part,count});
  }
  if (!rows.length) throw Error('선택한 범위에 품목과 수량이 없습니다.');
  return rows;
}

self.onmessage = ({data}) => {
  try {
    let result;
    if (data.action === 'open') {
      workbook = XLSX.read(data.buffer,{sheetRows:10001,sheetStubs:true,cellFormula:true,cellHTML:false,cellText:false,WTF:false});
      result = workbook.SheetNames.filter((_,i)=>!workbook.Workbook?.Sheets?.[i]?.Hidden);
      if (!result.length) throw Error('표시된 시트가 없습니다.');
    } else if (data.action === 'describe') result=describe(data.sheet);
    else if (data.action === 'extract') result=extract(data.sheet,data.selection);
    else throw Error('올바르지 않은 요청입니다.');
    self.postMessage({result});
  } catch (error) {
    self.postMessage({error:error.message});
  }
};
