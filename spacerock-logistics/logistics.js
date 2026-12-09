const Logistics = (() => {
  function canvas(width, height) {
    return Object.assign(document.createElement('canvas'), {width, height});
  }
  function sample() {
    const image = canvas(320, 240);
    const ctx = image.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 320, 240);
    ctx.fillStyle = 'black';
    ctx.font = '16px sans-serif';
    ctx.fillText('A-01   |   MATERIAL SCHEDULE', 16, 30);
    ctx.strokeRect(16, 50, 288, 162);
    ctx.font = 'bold 26px monospace';
    ctx.fillText('F01  020', 32, 108);
    ctx.fillText('P01  018', 32, 152);
    return image;
  }
  async function recognize(image) {
    const assets = new URL('ocr/', document.baseURI);
    const worker = await Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, {
      workerPath:new URL('worker.min.js', assets).href,
      corePath:new URL('tesseract-core-lstm.wasm.js', assets).href,
      langPath:assets.href,
      workerBlobURL:false,
      cacheMethod:'none',
    });
    try {
      await worker.setParameters({tessedit_pageseg_mode:Tesseract.PSM.SPARSE_TEXT});
      const {data} = await worker.recognize(image, {}, {text:true, blocks:true});
      const digits = token => token.replace(/[Oo]/g, '0').replace(/[Il]/g, '1');
      const rows = Array.from(data.text.matchAll(/^[ \t]*([A-Za-z])([0-9OoIl]{2})[ \t]+([0-9OoIl]{1,4})[ \t]*$/gm),
        ([, prefix, suffix, quantity]) => prefix.toUpperCase() + digits(suffix) + ' ' + Number(digits(quantity)));
      return {data, raw:rows.join('\n')};
    } finally {
      await worker.terminate();
    }
  }
  function plan(state, raw) {
    const counts = new Map();
    for (const line of raw.trim().split('\n')) {
      const match = line.trim().toUpperCase().match(/^([A-Z][0-9]{2})\s+([1-9][0-9]{0,3})$/);
      if (!match) throw Error('한 줄에 품목 코드와 수량을 입력하세요. 예: F01 20');
      counts.set(match[1], (counts.get(match[1]) || 0) + Number(match[2]));
    }
    const materials = Array.from(counts, ([code, qty]) => {
      const item = state.equipment.find(e => e.code === code);
      if (!item || !(item.kg > 0)) throw Error(code + '의 자재 코드와 단위 중량을 등록하세요.');
      if (qty > item.total - item.deployed - item.maint) throw Error(item.type + ' 가용 재고가 부족합니다.');
      return {id:item.id, name:item.type, code, qty, kg:item.kg};
    }).sort((a,b) => b.kg - a.kg);
    const fleet = state.vehicles.filter(v => v.status === '대기' && v.capacity > 0)
      .sort((a,b) => b.capacity - a.capacity)
      .map(v => ({id:v.id, name:v.name, plate:v.plate, preferred:v.driver, capacity:v.capacity, remaining:v.capacity, lines:[]}));
    for (const material of materials) {
      let outstanding = material.qty;
      for (const vehicle of fleet) {
        const qty = Math.min(outstanding, Math.floor(vehicle.remaining / material.kg));
        if (!qty) continue;
        vehicle.lines.push({...material, qty});
        vehicle.remaining -= qty * material.kg;
        outstanding -= qty;
        if (!outstanding) break;
      }
      if (outstanding) throw Error('대기 차량의 등록 적재중량으로 모든 자재를 배차할 수 없습니다.');
    }
    return {materials, fleet:fleet.filter(v => v.lines.length)};
  }
  function assignPeople(state, result, crewCount) {
    const available = state.people.filter(person => person.status === '대기');
    const drivers = available.filter(person => person.role === '운전기사');
    const crew = available.filter(person => ['현장기사','일용직','설치기사'].includes(person.role));
    if (drivers.length < result.fleet.length) {
      throw Error('대기 운전기사 ' + result.fleet.length + '명이 필요합니다. 현재 ' + drivers.length + '명입니다.');
    }
    if (crew.length < crewCount) {
      throw Error('대기 현장 작업자 ' + crewCount + '명이 필요합니다. 현재 ' + crew.length + '명입니다.');
    }
    const used = new Set();
    for (const vehicle of result.fleet) {
      const preferred = drivers.find(person => person.name === vehicle.preferred && !used.has(person.id));
      if (preferred) {
        vehicle.driver = preferred;
        used.add(preferred.id);
      }
    }
    for (const vehicle of result.fleet) {
      vehicle.driver ??= drivers.find(person => !used.has(person.id));
      used.add(vehicle.driver.id);
    }
    result.crew = crew.slice(0,crewCount);
    return result;
  }
  function mount(root, state, save) {
    root.innerHTML = `<div class="cd"><h2>도면·출고</h2><p>합성 데이터 검증판 · PNG 자재표 또는 치수가 표시된 직교 배치를 판독합니다. 산출 수량을 검토한 뒤 차량과 인력을 배정하세요.</p>
      <p>인력 탭에서 운전기사와 현장기사·일용직을 대기 상태로 등록하세요. 차량당 운전기사 1명이 필요합니다.</p>
      <a class="btn" href="#document-input">엑셀·배차자료 가져오기</a><br>
      <label>산출 방식 <select id="drawing-mode"><option value="auto">자동 확인</option><option value="geometry">선·치수</option><option value="table">자재표</option></select></label>
      <label>도면 PNG <input id="drawing" type="file" accept="image/png"></label>
      <button class="btn" id="sample">샘플 도면 판독</button><button class="btn" id="template">샘플 PNG 저장</button>
      <button class="btn" id="geometry-sample">선·치수 샘플 판독</button><button class="btn" id="geometry-template">선·치수 PNG 저장</button>
      <div id="drawing-preview"></div>
      <p id="drawing-result" style="white-space:pre-wrap"></p>
      <label for="takeoff">품목 코드와 수량</label><br><textarea id="takeoff" rows="4" placeholder="F01 20"></textarea><br>
      <label>출고 현장 <select id="out-project"></select></label>
      <label>출고 일시 <input id="departure" type="datetime-local"></label>
      <label>현장 작업자 <input id="crew-count" type="number" min="0" max="100" style="width:5em"> 명</label>
      <button class="btn" id="calculate">물량 산출·자동 배차</button>
      <button class="btn btn-p" id="issue" disabled>출고 확정</button>
      <p role="status" id="out-status"></p><pre id="out-detail" style="white-space:pre-wrap"></pre>
      <button class="btn" id="print-slip" hidden>출고서 인쇄·PDF 저장</button></div>
      <section id="document-input" aria-label="문서 가져오기">${LogisticsDocuments.markup}</section>
      <div class="cd"><h3>자재 및 차량 설정</h3>
      <label>등록 자재 <select id="out-item"></select></label>
      <label>코드 <input id="out-code" size="4" maxlength="3"></label>
      <label>단위 중량(kg) <input id="out-kg" type="number" min="1" max="100000"></label>
      <button class="btn" id="save-item">자재 설정 저장</button><br>
      <label>등록 차량 <select id="out-vehicle"></select></label>
      <label>적재한도(kg) <input id="out-capacity" type="number" min="1" max="100000"></label>
      <button class="btn" id="save-vehicle">적재한도 저장</button></div>
      <div class="cd"><details><summary>형상 산출 기준과 지원 도면</summary>
      <p>직사각형 외곽과 전체 폭을 가로지르는 직교 격자를 지원합니다. 가로 치수는 외곽 위 또는 아래, 세로 치수는 좌우에 가로로 표기하세요. 단위는 mm, cm, m를 지원하며 생략하면 mm입니다.</p>
      <p>프레임은 격자 변을 부재 길이로 나누어 올림합니다. 패널은 구획별로 가로·세로 필요 장수를 올림해 곱합니다. 절단 잔재는 재사용하지 않는 기준입니다.</p>
      <label>프레임 코드 <input id="frame-code" size="4" maxlength="3"></label>
      <label>부재 길이(mm) <input id="frame-mm" type="number" min="100" max="20000"></label><br>
      <label>패널 코드 <input id="panel-code" size="4" maxlength="3"></label>
      <label>패널 폭(mm) <input id="panel-width" type="number" min="100" max="20000"></label>
      <label>패널 깊이(mm) <input id="panel-depth" type="number" min="100" max="20000"></label>
      <button class="btn" id="save-rule">형상 기준 저장</button></details></div>
      <div class="cd"><h3>발행한 출고서</h3><div id="slips"></div></div>`;
    const $ = id => root.querySelector('#' + id);
    const rows = (id, data, key) => {
      for (const row of data) $(id).add(new Option(row[key], row.id));
    };
    rows('out-item', state.equipment, 'type');
    rows('out-vehicle', state.vehicles, 'name');
    rows('out-project', state.projects, 'name');
    const storedRule = {...DrawingGeometry.defaults,...state.drawingRule};
    const ruleFields = {frameCode:'frame-code', panelCode:'panel-code', frameMm:'frame-mm',
      panelWidthMm:'panel-width', panelDepthMm:'panel-depth'};
    for (const [key,id] of Object.entries(ruleFields)) $(id).value = storedRule[key];
    const nextDay = new Date();
    nextDay.setDate(nextDay.getDate() + 1);
    $('departure').value = [nextDay.getFullYear(), String(nextDay.getMonth()+1).padStart(2,'0'),
      String(nextDay.getDate()).padStart(2,'0')].join('-') + 'T09:00';
    function projectCrew() {
      const project = state.projects.find(p => String(p.id) === $('out-project').value);
      $('crew-count').value = project?.team || 0;
    }
    projectCrew();
    let source = '';
    let approved;
    let receipt;
    let readVersion = 0;
    state.outboundReceipts ??= [];
    const status = message => $('out-status').textContent = message;
    function reset() {
      $('issue').disabled = true;
      $('print-slip').hidden = true;
      $('out-detail').textContent = '';
      receipt = undefined;
      approved = undefined;
    }
    function run(action) {
      try { action(); } catch (error) { reset(); status(error.message); }
    }
    function showPlan(result) {
      const total = result.materials.reduce((kg, line) => kg + line.qty * line.kg, 0);
      return ['총 중량 ' + total + ' kg', ...result.materials.map(m => m.code + ' ' + m.name + ' × ' + m.qty),
        '', '차량 및 운전자', ...result.fleet.map(v => v.name + (v.plate ? ' (' + v.plate + ')' : '') +
          ' · ' + (v.capacity-v.remaining) + ' / ' + v.capacity + ' kg · 운전 ' + v.driver.name +
          ' · ' + v.lines.map(m => m.code + ' × ' + m.qty).join(', ')),
        '', '현장 작업자 ' + result.crew.length + '명' + (result.crew.length ? ' · ' + result.crew.map(p => p.name).join(', ') : '')].join('\n');
    }
    function showReceipt(record) {
      reset();
      receipt = record;
      $('out-detail').textContent = record.text;
      $('print-slip').hidden = false;
    }
    function updateHistory() {
      $('slips').replaceChildren(...state.outboundReceipts.map(record => {
        const button = document.createElement('button');
        button.className = 'btn';
        button.textContent = record.title;
        button.onclick = () => showReceipt(record);
        return button;
      }));
    }
    async function read(image, version, mode) {
      if (!root.isConnected || version !== readVersion) return;
      $('drawing-preview').replaceChildren(image);
      image.style.maxWidth = '100%';
      status('도면을 판독하고 있습니다.');
      try {
        const ocr = await recognize(image);
        if (!root.isConnected || version !== readVersion) return;
        reset();
        if (mode !== 'geometry' && ocr.raw) {
          source = 'PNG 자재표';
          $('takeoff').value = ocr.raw;
        } else {
          if (mode === 'table') throw Error('자재표의 품목 코드와 수량을 읽지 못했습니다.');
          const calculation = DrawingGeometry.calculate(image, ocr.data, state.drawingRule ?? DrawingGeometry.defaults);
          source = calculation.description;
          $('takeoff').value = calculation.raw;
          const ctx = image.getContext('2d');
          ctx.strokeStyle = '#1565cc';
          ctx.lineWidth = Math.max(2,image.width/500);
          const {x,y} = calculation.shape;
          ctx.beginPath();
          x.forEach(position => {ctx.moveTo(position,y[0]);ctx.lineTo(position,y.at(-1));});
          y.forEach(position => {ctx.moveTo(x[0],position);ctx.lineTo(x.at(-1),position);});
          ctx.stroke();
        }
        $('drawing-result').textContent = source;
        status('판독 완료. 도면과 비교해 산출 수량을 확인하세요.');
      } catch (error) {
        if (version === readVersion) status(error.message);
      }
    }
    function startRead() {
      reset();
      $('takeoff').value = '';
      $('drawing-result').textContent = '';
      $('drawing-preview').replaceChildren();
      source = '';
      return ++readVersion;
    }
    $('sample').onclick = () => read(sample(), startRead(), 'table');
    $('geometry-sample').onclick = () => read(DrawingGeometry.sample(), startRead(), 'geometry');
    function downloadSample(image, name) {
      const link = document.createElement('a');
      link.download = name;
      link.href = image.toDataURL();
      document.body.append(link);
      link.click();
      link.remove();
    }
    $('template').onclick = () => downloadSample(sample(), 'A-01.png');
    $('geometry-template').onclick = () => downloadSample(DrawingGeometry.sample(), 'G-01.png');
    $('drawing').onchange = async event => {
      const file = event.target.files[0];
      if (!file) return;
      const version = startRead();
      const mode = $('drawing-mode').value;
      try {
        if (file.type !== 'image/png' || file.size > 8000000) throw Error('8MB 이하 PNG를 선택하세요.');
        const bitmap = await createImageBitmap(file);
        try {
          if (!root.isConnected || event.target.files[0] !== file) return;
          if (bitmap.width * bitmap.height > 12000000) throw Error('1,200만 픽셀 이하 도면을 선택하세요.');
          const image = canvas(bitmap.width, bitmap.height);
          image.getContext('2d').drawImage(bitmap, 0, 0);
          await read(image, version, mode);
        } finally { bitmap.close(); }
      } catch (error) { if (version === readVersion) status(error.message); }
    };
    const current = () => {
      const project = state.projects.find(p => String(p.id) === $('out-project').value);
      if (!project) throw Error('프로젝트 탭에서 출고 현장을 등록하세요.');
      const crewCount = $('crew-count').valueAsNumber;
      if (!Number.isInteger(crewCount) || crewCount < 0 || crewCount > 100) throw Error('현장 작업자 수를 0~100명으로 입력하세요.');
      const departure = $('departure').value;
      if (!departure) throw Error('출고 일시를 선택하세요.');
      const result = assignPeople(state, plan(state, $('takeoff').value), crewCount);
      const detail = ['현장 ' + project.name, '출고 예정 ' + departure.replace('T',' '),
        '산출 근거 ' + (source || '직접 입력'), '', showPlan(result)].join('\n');
      return {project, result, detail, departure};
    };
    $('calculate').onclick = () => run(() => {
      reset();
      approved = current().detail;
      $('out-detail').textContent = approved;
      $('issue').disabled = false;
      status('자재, 차량, 운전자 및 작업자 배정을 확인하고 출고를 확정하세요.');
    });
    function issue() {
      const {project, result, detail} = current();
      if (detail !== approved) throw Error('출고 조건이 바뀌었습니다. 출고 계획을 다시 계산하세요.');
      const title = '출고서 ' + String(state.outboundReceipts.length + 1).padStart(4, '0');
      const record = {title, text:[title, new Date().toLocaleString('ko-KR'), '', detail].join('\n')};
      const next = structuredClone(state);
      for (const row of result.materials) next.equipment.find(item => item.id === row.id).deployed += row.qty;
      for (const row of result.fleet) Object.assign(next.vehicles.find(vehicle => vehicle.id === row.id), {
        status:'예약', dest:project.name, driver:row.driver.name, outbound:title,
      });
      for (const person of [...result.fleet.map(row => row.driver),...result.crew]) {
        Object.assign(next.people.find(row => row.id === person.id), {status:'예약', site:project.name, outbound:title});
      }
      next.outboundReceipts.push(record);
      save(next);
      Object.assign(state,next);
      showReceipt(record);
      updateHistory();
      status('출고서를 발행하고 자재·차량·인력에 반영했습니다.');
    }
    $('issue').onclick = async () => {
      $('issue').disabled = true;
      try {
        if (navigator.locks) await navigator.locks.request('spacerock-logistics-issue',issue);
        else issue();
      } catch (error) { reset(); status(error.message); }
    };
    $('print-slip').onclick = () => {
      const printable = document.createElement('pre');
      printable.className = 'out-print';
      printable.textContent = receipt.text;
      const style = document.createElement('style');
      style.textContent = '@media print{body>*:not(.out-print){display:none!important}.out-print{display:block!important;white-space:pre-wrap;font:14pt sans-serif}}';
      printable.style.display = 'none';
      document.head.append(style);
      document.body.append(printable);
      try { window.print(); } finally { printable.remove(); style.remove(); }
    };
    const item = () => state.equipment.find(row => String(row.id) === $('out-item').value);
    const vehicle = () => state.vehicles.find(row => String(row.id) === $('out-vehicle').value);
    $('out-item').onchange = () => {
      $('out-code').value = item()?.code ?? '';
      $('out-kg').value = item()?.kg ?? '';
    };
    $('out-vehicle').onchange = () => { $('out-capacity').value = vehicle()?.capacity ?? ''; };
    $('save-item').onclick = () => run(() => {
      const code = $('out-code').value.trim().toUpperCase();
      const kg = $('out-kg').valueAsNumber;
      if (!item() || !/^[A-Z][0-9]{2}$/.test(code) || !Number.isInteger(kg) || kg < 1 || kg > 100000) throw Error('자재, 코드(A00 형식), 단위 중량(1~100,000kg)을 확인하세요.');
      if (state.equipment.some(row => row !== item() && row.code === code)) throw Error('이미 사용 중인 자재 코드입니다.');
      const equipment = state.equipment.map(row => row === item() ? {...row,code,kg} : row);
      save({...state,equipment});
      state.equipment = equipment;
      reset();
      status('자재 설정을 저장했습니다.');
    });
    $('save-vehicle').onclick = () => run(() => {
      const capacity = $('out-capacity').valueAsNumber;
      if (!vehicle() || !Number.isInteger(capacity) || capacity < 1 || capacity > 100000) throw Error('차량과 적재한도(1~100,000kg)를 확인하세요.');
      const vehicles = state.vehicles.map(row => row === vehicle() ? {...row,capacity} : row);
      save({...state,vehicles});
      state.vehicles = vehicles;
      reset();
      status('적재한도를 저장했습니다.');
    });
    $('save-rule').onclick = () => run(() => {
      const rule = {};
      for (const [key,id] of Object.entries(ruleFields)) {
        const field = $(id);
        rule[key] = field.type === 'number' ? field.valueAsNumber : field.value.trim().toUpperCase();
      }
      if (![rule.frameCode,rule.panelCode].every(code => state.equipment.some(row => row.code === code)) ||
          ![rule.frameMm,rule.panelWidthMm,rule.panelDepthMm].every(value => Number.isInteger(value) && value >= 100 && value <= 20000)) {
        throw Error('등록된 자재 코드를 선택하고 규격을 100~20,000mm로 입력하세요.');
      }
      save({...state,drawingRule:rule});
      state.drawingRule = rule;
      startRead();
      $('drawing').value = '';
      status('형상 기준을 저장했습니다. 도면을 다시 판독하세요.');
    });
    $('takeoff').oninput = () => { ++readVersion; reset(); source = '검토 후 수동 입력'; status(''); };
    $('out-project').onchange = () => { projectCrew(); reset(); };
    $('departure').oninput = $('crew-count').oninput = reset;
    $('drawing-mode').onchange = () => {
      startRead();
      $('drawing').value = '';
      status('산출 방식을 변경했습니다. 도면을 다시 선택하세요.');
    };
    $('out-item').onchange();
    $('out-vehicle').onchange();
    updateHistory();
    LogisticsDocuments.mount(root,state,{begin:startRead,apply:(raw,description)=>{
      $('takeoff').value=raw;
      source=description;
      $('drawing-result').textContent=description;
      status('엑셀 수량을 반영했습니다. 배차 전에 품목과 수량을 확인하세요.');
    }});
  }
  return {mount, plan};
})();
