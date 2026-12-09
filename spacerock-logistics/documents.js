const LogisticsDocuments = (() => {
  const assets = new URL('./', document.baseURI);
  const mb = 1024 * 1024;
  const text = value => typeof value === 'object' ? '오류 또는 미계산' : String(value ?? '');
  const key = value => value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();

  // Check archive budgets before handing an Office ZIP to a parser.
  function checkOfficeZip(buffer, budget) {
    const view = new DataView(buffer);
    let end = buffer.byteLength - 22;
    const limit = Math.max(0,end-65535);
    while (end >= limit && (view.getUint32(end,true) !== 0x06054b50 ||
           end+22+view.getUint16(end+20,true)!==buffer.byteLength)) end--;
    if (end < limit) throw Error('올바른 Office 파일을 선택하세요.');
    const entries = view.getUint16(end+10,true);
    let pos = view.getUint32(end+16,true);
    let total = 0;
    if (entries > 3500 || view.getUint16(end+4,true) || view.getUint16(end+6,true)) throw Error('지원 범위를 초과한 압축 파일입니다.');
    for (let i=0;i<entries;i++) {
      if (pos+46>end || view.getUint32(pos,true)!==0x02014b50) throw Error('손상된 Office 파일입니다.');
      const length = view.getUint32(pos+24,true);
      total += length;
      if (length > 32*mb || total > budget) throw Error('문서 내부 데이터가 너무 큽니다. 필요한 시트나 슬라이드만 저장하세요.');
      pos += 46+view.getUint16(pos+28,true)+view.getUint16(pos+30,true)+view.getUint16(pos+32,true);
    }
    if (pos>end) throw Error('손상된 Office 파일입니다.');
  }

  const markup = `<div class="cd"><h3>담당자 자료 ZIP</h3>
    <p>압축 파일을 선택하면 앱에서 출고 내역서와 배차 참고자료를 고를 수 있습니다. 파일은 이 기기에서 처리됩니다.</p>
    <label>자료 ZIP <input id="office-zip" type="file" accept=".zip,application/zip"></label>
    <p id="office-zip-note" role="status"></p></div>
    <div class="cd"><h3>출고수량확인 · 엑셀</h3>
    <p>HALL·TFS 등 규격별 엑셀(.xlsx, .xls)을 선택하세요. 여러 파일을 고른 경우 한 파일과 한 시트를 골라 반영합니다. 출고수량확인 시트를 먼저 찾으세요.</p>
    <label>엑셀 파일 <input id="stock-workbooks" type="file" accept=".xlsx,.xls" multiple></label>
    <a class="btn" href="sample-materials.xlsx" download>예제 엑셀</a>
    <p id="stock-feedback" role="status"></p>
    <div id="stock-source" hidden>
      <label>선택한 파일 <select id="stock-books" style="max-width:100%"></select></label>
      <label>시트 <select id="stock-sheet" style="max-width:100%"></select></label>
    </div>
    <div id="stock-setup" hidden>
      <div style="overflow:auto;max-height:260px"><table id="stock-preview" aria-label="시트 미리보기"></table></div>
      <p>품목 코드 열 또는 앱에 등록한 자재명 열과 출고 수량 열을 지정하세요. 합계·비고 행은 범위에서 빼세요.</p>
      <label>품목 열 <select id="stock-item"></select></label>
      <label>출고 수량 열 <select id="stock-qty"></select></label>
      <label>첫 데이터 행 <input id="stock-first" type="number" min="1" style="width:6em"></label>
      <label>마지막 행 <input id="stock-last" type="number" min="1" style="width:6em"></label>
      <button class="btn btn-p" id="stock-apply" type="button">수량 반영</button>
    </div>
    <details id="stock-figures" hidden><summary>통합문서에 포함된 참고 이미지</summary>
    <p>선택한 파일에 포함된 이미지입니다. 현재 시트와의 대응 관계는 원본에서 확인하세요.</p>
    <label>이미지 <select id="stock-figure"></select></label>
    <p id="stock-figure-note" role="status"></p>
    <img id="stock-image" alt="선택한 엑셀 참고 이미지" style="max-width:100%;max-height:65vh" hidden>
    </details></div>
    <div class="cd"><details><summary>차량 배차 참고자료 (.pptx)</summary>
    <p>슬라이드에 적힌 텍스트를 확인하고 차량 등록·적재한도 설정에 필요한 값을 참고하세요. 표, 도형의 텍스트를 표시합니다.</p>
    <p>배차 정보는 출고 내역서와 대조해 확인한 값만 차량 설정에 사용하세요.</p>
    <label id="fleet-archive-choice" hidden>ZIP 내 PPTX <select id="fleet-archive"></select></label>
    <label>배차 자료 <input id="fleet-deck" type="file" accept=".pptx"></label>
    <label id="fleet-choice" hidden>슬라이드 <select id="fleet-slide"></select></label>
    <p role="status" id="fleet-note"></p><pre id="fleet-text" style="white-space:pre-wrap;overflow-wrap:anywhere"></pre>
    </details></div>`;

  function mount(root,state,{begin,apply}) {
    const $ = id => root.querySelector('#'+id);
    let workbook;
    let books=[];
    let revision=0;
    let job;
    let workbookZip;
    let figureUrl;
    let figureRevision=0;
    const preferred = value => /출고수량확인/.test(value.normalize("NFKC").replace(/\s+/g,""));
    const feedback = message => { $('stock-feedback').textContent=message; };
    function stopWorker() {
      workbook?.terminate();
      workbook=undefined;
      job?.cancel();
    }
    function call(action, args={}, transfer=[]) {
      return new Promise((resolve,reject)=>{
        const worker=workbook;
        const timeout=setTimeout(()=>{
          tidy();
          if (workbook===worker) stopWorker();
          reject(Error('엑셀 읽기 시간이 초과됐습니다. 필요한 시트를 분리해 다시 선택하세요.'));
        },12000);
        function tidy() {
          clearTimeout(timeout);
          worker.removeEventListener('message',message);
          worker.removeEventListener('error',error);
          job=undefined;
        }
        const message=event=>{
          tidy();
          if (event.data.error) reject(Error(event.data.error));
          else resolve(event.data.result);
        };
        const error=()=>{
          tidy();
          reject(Error('엑셀을 읽지 못했습니다.'));
        };
        job={cancel:()=>{ tidy(); reject(new DOMException('취소','AbortError')); }};
        worker.addEventListener('message',message,{once:true});
        worker.addEventListener('error',error,{once:true});
        worker.postMessage({action,...args},transfer);
      });
    }
    const active = version => revision===version && root.isConnected;
    function displaySheet(info) {
      for (const id of ['stock-item','stock-qty']) {
        $(id).replaceChildren(new Option('열 선택',''),
          ...info.columns.map((column,i)=>{
            const heading=text(info.suggestion?.headers[i]).trim().slice(0,65);
            return new Option(column+(heading?' · '+heading:''),String(i));
          }));
      }
      const table=$('stock-preview');
      const tr=(values,tag)=>{
        const row=document.createElement('tr');
        row.append(...values.map(value=>{
          const cell=document.createElement(tag);
          cell.textContent=text(value).slice(0,100);
          return cell;
        }));
        return row;
      };
      const width=Math.min(info.columns.length,24);
      table.replaceChildren(tr(['행',...info.columns.slice(0,width)],'th'),
        ...info.preview.map(({row,record})=>tr([row,...record.slice(0,width)],'td')));
      $('stock-first').value=info.suggestion?.first ?? info.first;
      $('stock-last').value=info.last;
      $('stock-item').value=info.suggestion?.item ?? '';
      $('stock-qty').value=info.suggestion?.qty ?? '';
      $('stock-setup').hidden=false;
      feedback((info.suggestion?'열을 추정했습니다. 원본과 대조한 뒤 반영하세요.':'표를 보고 품목·수량 열과 행 범위를 직접 지정하세요.')+
        (info.columns.length>width?' 미리보기는 A–X 열까지 표시합니다.':''));
    }
    async function selectSheet() {
      $('stock-setup').hidden=true;
      if (!$('stock-sheet').value || !workbook || job) return;
      const version=revision;
      $('stock-sheet').disabled=true;
      try {
        const info=await call('describe',{sheet:$('stock-sheet').value});
        if(active(version)) displaySheet(info);
      } catch(error) { if(active(version)) feedback(error.message); }
      finally { if(active(version)) $('stock-sheet').disabled=false; }
    }
    function clearFigure() {
      ++figureRevision;
      if (figureUrl) URL.revokeObjectURL(figureUrl);
      figureUrl=undefined;
      $('stock-image').removeAttribute('src');
      $('stock-image').hidden=true;
      $('stock-figure-note').textContent='';
    }
    $('stock-figure').onchange=async()=>{
      clearFigure();
      const version=figureRevision;
      const file=workbookZip?.file($('stock-figure').value);
      if (!file) return;
      try {
        const blob=await file.async('blob');
        if (!root.isConnected || version!==figureRevision) return;
        if (blob.size>12*mb) throw Error('이미지가 너무 큽니다. 엑셀 원본에서 확인하세요.');
        const extension=file.name.split('.').at(-1).toLowerCase();
        figureUrl=URL.createObjectURL(new Blob([blob],{type:'image/'+(extension==='jpg'?'jpeg':extension)}));
        $('stock-image').src=figureUrl;
        $('stock-image').hidden=false;
      } catch(error) {
        if(version===figureRevision) $('stock-figure-note').textContent=error.message;
      }
    };
    async function openBook() {
      const version=++revision;
      stopWorker();
      clearFigure();
      workbookZip=undefined;
      $('stock-figures').hidden=true;
      $('stock-setup').hidden=true;
      $('stock-sheet').disabled=true;
      $('stock-sheet').replaceChildren(new Option('시트 선택',''));
      const file=books[Number($('stock-books').value)];
      if (!file || !$('stock-books').value) return;
      feedback('엑셀을 읽는 중입니다.');
      try {
        if (file.size>12*mb || !/\.xlsx?$/i.test(file.name)) throw Error('12MB 이하 .xlsx 또는 .xls 파일을 선택하세요.');
        const buffer=await file.arrayBuffer();
        if (!active(version)) return;
        if (buffer.byteLength>12*mb) throw Error('12MB 이하 엑셀 파일을 선택하세요.');
        const signature=new Uint8Array(buffer.slice(0,8));
        if (/\.xlsx$/i.test(file.name)) {
          checkOfficeZip(buffer,100*mb);
          const zip=await JSZip.loadAsync(buffer);
          if(!active(version)) return;
          const media=Object.keys(zip.files).filter(name=>/^xl\/media\/[^/]+\.(png|jpe?g|gif|webp)$/i.test(name));
          if(media.length) {
            workbookZip=zip;
            $('stock-figures').hidden=false;
            $('stock-figure').replaceChildren(new Option('참고 이미지 선택',''),
              ...media.map((path,i)=>new Option((i+1)+' · '+path.split('/').at(-1),path)));
          }
        }
        else if (![208,207,17,224,161,177,26,225].every((byte,index)=>signature[index]===byte)) throw Error('올바른 .xls 문서가 아닙니다.');
        workbook=new Worker(new URL('import-worker.js?v=1',assets));
        const source=workbookZip ? buffer.slice(0) : buffer;
        const names=await call('open',{buffer:source},[source]);
        if (!active(version)) return;
        $('stock-sheet').append(...names.map(name=>new Option(name,name)));
        $('stock-sheet').disabled=false;
        const matches=names.filter(preferred);
        if(names.length===1 || matches.length===1) {
          $('stock-sheet').value=matches[0] ?? names[0];
          await selectSheet();
        } else feedback('출고 수량을 반영할 시트를 선택하세요.');
      } catch(error) { if(active(version)) feedback(error.message); }
    }
    function showBooks(files) {
      books=files;
      $('stock-books').replaceChildren(new Option('파일 선택',''),
        ...books.map((file,index)=>new Option(file.label || file.name,String(index))));
      $('stock-source').hidden=!books.length;
      const matches=books.map((file,i)=>preferred(file.label || file.name)?i:-1).filter(i=>i>=0);
      if (books.length===1 || matches.length===1) $('stock-books').value=String(matches[0] ?? 0);
      void openBook();
    }
    $('stock-workbooks').onchange=event=>showBooks(Array.from(event.target.files));
    $('stock-books').onchange=openBook;
    $('stock-sheet').onchange=selectSheet;
    $('stock-apply').onclick=async()=>{
      if (!workbook || job) return;
      const version=revision;
      const sheet=$('stock-sheet').value;
      const file=books[Number($('stock-books').value)];
      const item=$('stock-item').value, qty=$('stock-qty').value;
      if (!item || !qty) { feedback('품목 열과 출고 수량 열을 선택하세요.'); return; }
      $('stock-apply').disabled=$('stock-sheet').disabled=true;
      try {
        const rows=await call('extract',{sheet,selection:{item:Number(item),qty:Number(qty),
          first:$('stock-first').valueAsNumber,last:$('stock-last').valueAsNumber}});
        if(!active(version)) return;
        const clean=[];
        const problems=[];
        let zeroRows=0;
        for(const {part,count,row} of rows) {
          const id=typeof part==='object'?'':String(part).trim().normalize('NFKC');
          const matches=state.equipment.filter(entry=>key(entry.type)===key(id) && entry.code);
          const code=/^[A-Z]\d{2}$/i.test(id)?id.toUpperCase():matches.length===1?matches[0].code:'';
          const raw=typeof count==='object'?'':String(count).trim();
          const quantity=/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(raw)?Number(raw.replace(/,/g,'')):NaN;
          if(quantity===0 && id) { zeroRows++; continue; }
          if(!/^[A-Z]\d{2}$/.test(code) || !Number.isInteger(quantity) || quantity<1 || quantity>9999) {
            problems.push(row);
          } else clean.push(code+' '+quantity);
        }
        if (problems.length) throw Error('품목 코드 또는 출고 수량을 확인할 행: '+problems.slice(0,12).join(', ')+
          (problems.length>12?' 외 '+(problems.length-12)+'행':'')+' (수량 1~9,999, 앱에 등록된 자재명 또는 품목 코드).');
        if (!clean.length) throw Error('반영할 출고 수량이 없습니다. 0개인 품목은 제외됩니다.');
        const takeoff=clean.join('\n');
        begin();
        apply(takeoff,'엑셀 '+file.name+' · '+sheet);
        feedback(clean.length+'개 행을 반영했습니다.'+(zeroRows?' 수량 0인 '+zeroRows+'개 행은 제외했습니다.':'')+' 위 품목과 수량을 확인하세요.');
        root.querySelector('#takeoff').scrollIntoView({block:'center',behavior:'smooth'});
      } catch(error) { if(active(version)) feedback(error.message); }
      finally {
        $('stock-apply').disabled=false;
        if(active(version)) $('stock-sheet').disabled=false;
      }
    };

    let presentations=[];
    let deckVersion=0;
    async function openDeck(file) {
      const version=++deckVersion;
      const live=()=>version===deckVersion&&root.isConnected;
      $('fleet-choice').hidden=true;
      $('fleet-text').textContent='';
      $('fleet-note').textContent='';
      if (!file) return;
      $('fleet-note').textContent='슬라이드를 읽는 중입니다.';
      try {
        if(file.size>15*mb || !/\.pptx$/i.test(file.name)) throw Error('15MB 이하 .pptx 파일을 선택하세요.');
        const buffer=await file.arrayBuffer();
        if(!live()) return;
        if(buffer.byteLength>15*mb) throw Error('15MB 이하 .pptx 파일을 선택하세요.');
        checkOfficeZip(buffer,100*mb);
        const zip=await JSZip.loadAsync(buffer);
        const paths=Object.keys(zip.files).filter(path=>/^ppt\/slides\/slide\d+\.xml$/.test(path))
          .sort((a,b)=>Number(a.match(/(\d+)\.xml$/)[1])-Number(b.match(/(\d+)\.xml$/)[1]));
        if (!paths.length || paths.length>200) throw Error('슬라이드가 없거나 200장을 초과합니다.');
        const slides=[];
        for(const path of paths) {
          if (!live()) return;
          const raw=await zip.file(path).async('string');
          if(raw.length>2*mb) throw Error('슬라이드 텍스트가 너무 큽니다.');
          const doc=new DOMParser().parseFromString(raw,'application/xml');
          const lines=Array.from(doc.getElementsByTagNameNS('*','p'),paragraph=>
            Array.from(paragraph.getElementsByTagNameNS('*','t'),node=>node.textContent).join('')).filter(Boolean);
          slides.push(lines.join('\n'));
        }
        if(!live()) return;
        presentations=slides;
        $('fleet-slide').replaceChildren(...slides.map((_,index)=>new Option((index+1)+'번 슬라이드',String(index))));
        $('fleet-choice').hidden=false;
        $('fleet-note').textContent=slides.length+'장 · 배차 참고용 텍스트';
        $('fleet-slide').onchange();
      } catch(error) { if(live()) $('fleet-note').textContent=error.message; }
    }
    $('fleet-deck').onchange=event=>openDeck(event.target.files[0]);
    let officeVersion=0;
    let decks=[];
    $('fleet-archive').onchange=()=>openDeck(decks[Number($('fleet-archive').value)]);
    $('office-zip').onchange=async event=>{
      const file=event.target.files[0];
      if(!file) return;
      const version=++officeVersion;
      const note=$('office-zip-note');
      note.textContent='ZIP의 파일 목록을 읽는 중입니다.';
      const live=()=>version===officeVersion&&root.isConnected;
      try {
        if(file.size>60*mb) throw Error('60MB 이하 ZIP을 선택하세요.');
        const buffer=await file.arrayBuffer();
        if(!live()) return;
        checkOfficeZip(buffer,250*mb);
        const zip=await JSZip.loadAsync(buffer,{decodeFileName:bytes=>{
          try { return new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
          catch { return new TextDecoder('euc-kr').decode(bytes); }
        }});
        if(!live()) return;
        const files=[];
        for(const entry of Object.values(zip.files)) {
          if (entry.dir || /(?:^|\/)(?:__MACOSX|~\$)/.test(entry.name)) continue;
          const name=entry.name.split('/').at(-1);
          if(!/\.(xlsx?|pptx)$/i.test(name)) continue;
          files.push({name,label:entry.name,arrayBuffer:()=>entry.async('arraybuffer')});
        }
        const excel=files.filter(file=>/\.xlsx?$/i.test(file.name));
        decks=files.filter(file=>/\.pptx$/i.test(file.name));
        showBooks(excel);
        void openDeck(undefined);
        $('fleet-archive-choice').hidden=!decks.length;
        $('fleet-archive').replaceChildren(new Option('PPTX 선택',''),
          ...decks.map((file,index)=>new Option(file.label,String(index))));
        note.textContent='엑셀 '+excel.length+'개 · PPTX '+decks.length+
          '개. 아래에서 사용할 출고 내역서와 배차 참고자료를 고르세요.';
      } catch(error) { if(live()) note.textContent=error.message; }
    };
    $('fleet-slide').onchange=()=>{
      $('fleet-text').textContent=presentations[Number($('fleet-slide').value)]||
        '텍스트를 찾지 못했습니다. 이미지로 삽입된 표는 원본에서 확인하세요.';
    };
    // Release the worker when the user leaves the outbound tab.
    const observer=new MutationObserver(()=>{
      if(root.isConnected) return;
      stopWorker();
      clearFigure();
      observer.disconnect();
    });
    observer.observe(root.parentElement,{childList:true});
  }

  return {markup,mount};
})();
