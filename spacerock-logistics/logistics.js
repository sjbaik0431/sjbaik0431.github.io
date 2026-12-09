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
      const {data} = await worker.recognize(image);
      const digits = token => token.replace(/[Oo]/g, '0').replace(/[Il]/g, '1');
      const rows = Array.from(data.text.matchAll(/^[ \t]*([A-Za-z])([0-9OoIl]{2})[ \t]+([0-9OoIl]{1,4})[ \t]*$/gm),
        ([, prefix, suffix, quantity]) => prefix.toUpperCase() + digits(suffix) + ' ' + Number(digits(quantity)));
      if (!rows.length) throw Error('품목 코드를 판독하지 못했습니다. 자재표를 잘라 다시 올리거나 품목과 수량을 직접 입력하세요.');
      return rows.join('\n');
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
      .map(v => ({id:v.id, name:v.name, remaining:v.capacity, lines:[]}));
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
  function mount(root, state, save) {
    root.innerHTML = `<div class="cd"><h2>도면·출고</h2><p>합성 데이터 검증판 · PNG 도면에서 영문 품목 코드와 수량이 있는 자재표를 브라우저에서 판독합니다. 판독된 품목과 수량을 확인한 뒤 배차하세요.</p>
      <label>도면 PNG <input id="drawing" type="file" accept="image/png"></label>
      <button class="btn" id="sample">샘플 도면 판독</button><button class="btn" id="template">샘플 PNG 저장</button>
      <div id="drawing-preview"></div>
      <label for="takeoff">품목 코드와 수량</label><br><textarea id="takeoff" rows="4" placeholder="F01 20"></textarea><br>
      <label>출고 현장 <select id="out-project"></select></label>
      <button class="btn" id="calculate">물량 산출·자동 배차</button>
      <button class="btn btn-p" id="issue" disabled>출고 확정</button>
      <p role="status" id="out-status"></p><pre id="out-detail" style="white-space:pre-wrap"></pre>
      <button class="btn" id="print-slip" hidden>출고서 인쇄·PDF 저장</button></div>
      <div class="cd"><h3>자재 및 차량 설정</h3>
      <label>등록 자재 <select id="out-item"></select></label>
      <label>코드 <input id="out-code" size="4" maxlength="3"></label>
      <label>단위 중량(kg) <input id="out-kg" type="number" min="1" max="100000"></label>
      <button class="btn" id="save-item">자재 설정 저장</button><br>
      <label>등록 차량 <select id="out-vehicle"></select></label>
      <label>적재한도(kg) <input id="out-capacity" type="number" min="1" max="100000"></label>
      <button class="btn" id="save-vehicle">적재한도 저장</button></div>
      <div class="cd"><h3>발행한 출고서</h3><div id="slips"></div></div>`;
    const $ = id => root.querySelector('#' + id);
    const rows = (id, data, key) => {
      for (const row of data) $(id).add(new Option(row[key], row.id));
    };
    rows('out-item', state.equipment, 'type');
    rows('out-vehicle', state.vehicles, 'name');
    rows('out-project', state.projects, 'name');
    let receipt;
    let readVersion = 0;
    const history = state.outboundReceipts ??= [];
    const status = message => $('out-status').textContent = message;
    function reset() {
      $('issue').disabled = true;
      $('print-slip').hidden = true;
      $('out-detail').textContent = '';
      receipt = undefined;
    }
    function run(action) {
      try { action(); } catch (error) { reset(); status(error.message); }
    }
    function showPlan(result) {
      const total = result.materials.reduce((kg, line) => kg + line.qty * line.kg, 0);
      return ['총 중량 ' + total + ' kg', ...result.materials.map(m => m.code + ' ' + m.name + ' × ' + m.qty),
        '', ...result.fleet.map(v => v.name + ' · ' + v.lines.map(m => m.code + ' × ' + m.qty).join(', '))].join('\n');
    }
    function showReceipt(record) {
      reset();
      receipt = record;
      $('out-detail').textContent = record.text;
      $('print-slip').hidden = false;
    }
    function updateHistory() {
      $('slips').replaceChildren(...history.map(record => {
        const button = document.createElement('button');
        button.className = 'btn';
        button.textContent = record.title;
        button.onclick = () => showReceipt(record);
        return button;
      }));
    }
    async function read(image, version) {
      if (!root.isConnected || version !== readVersion) return;
      $('drawing-preview').replaceChildren(image);
      image.style.maxWidth = '100%';
      status('자재표를 판독하고 있습니다.');
      try {
        const raw = await recognize(image);
        if (!root.isConnected || version !== readVersion) return;
        reset();
        $('takeoff').value = raw;
        status('자재표 판독 완료. 도면과 비교해 누락된 품목과 수량을 확인하세요.');
      } catch (error) {
        if (version === readVersion) status(error.message);
      }
    }
    function startRead() {
      reset();
      $('takeoff').value = '';
      return ++readVersion;
    }
    $('sample').onclick = () => read(sample(), startRead());
    $('template').onclick = () => {
      const link = document.createElement('a');
      link.download = 'A-01.png';
      link.href = sample().toDataURL();
      link.click();
    };
    $('drawing').onchange = async event => {
      const file = event.target.files[0];
      if (!file) return;
      const version = startRead();
      try {
        if (file.type !== 'image/png' || file.size > 8000000) throw Error('8MB 이하 PNG를 선택하세요.');
        const bitmap = await createImageBitmap(file);
        try {
          if (!root.isConnected || event.target.files[0] !== file) return;
          if (bitmap.width * bitmap.height > 12000000) throw Error('1,200만 픽셀 이하 도면을 선택하세요.');
          const image = canvas(bitmap.width, bitmap.height);
          image.getContext('2d').drawImage(bitmap, 0, 0);
          await read(image, version);
        } finally { bitmap.close(); }
      } catch (error) { if (version === readVersion) status(error.message); }
    };
    const current = () => {
      const project = state.projects.find(p => String(p.id) === $('out-project').value);
      if (!project) throw Error('프로젝트 탭에서 출고 현장을 등록하세요.');
      return {project, result:plan(state, $('takeoff').value)};
    };
    $('calculate').onclick = () => run(() => {
      reset();
      $('out-detail').textContent = showPlan(current().result);
      $('issue').disabled = false;
      status('배차안을 확인하고 출고를 확정하세요.');
    });
    $('issue').onclick = () => run(() => {
      const {project, result} = current();
      const title = '출고서 ' + String(history.length + 1).padStart(4, '0');
      const record = {title, text:[title, new Date().toLocaleString('ko-KR'), '현장 ' + project.name, '', showPlan(result)].join('\n')};
      for (const row of result.materials) state.equipment.find(item => item.id === row.id).deployed += row.qty;
      for (const row of result.fleet) Object.assign(state.vehicles.find(vehicle => vehicle.id === row.id), {status:'예약', dest:project.name});
      history.push(record);
      save();
      showReceipt(record);
      updateHistory();
      status('출고서를 발행하고 재고 및 배차 상태를 반영했습니다.');
    });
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
      Object.assign(item(), {code, kg});
      reset();
      save();
      status('자재 설정을 저장했습니다.');
    });
    $('save-vehicle').onclick = () => run(() => {
      const capacity = $('out-capacity').valueAsNumber;
      if (!vehicle() || !Number.isInteger(capacity) || capacity < 1 || capacity > 100000) throw Error('차량과 적재한도(1~100,000kg)를 확인하세요.');
      vehicle().capacity = capacity;
      reset();
      save();
      status('적재한도를 저장했습니다.');
    });
    $('takeoff').oninput = () => { ++readVersion; reset(); status(''); };
    $('out-project').onchange = reset;
    $('out-item').onchange();
    $('out-vehicle').onchange();
    updateHistory();
  }
  return {mount, plan};
})();
