(() => {
  if (guideSimulation) return;
  const entry = document.querySelector('#guide-open');
  const assetRoot = new URL('./',document.baseURI);
  const tab = index => '#tabs .tab:nth-child(' + index + ')';
  const rectangle = 'F01 18\nP01 24';
  let active;

  function openGuide() {
    if (active) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'guide-dialog';
    dialog.setAttribute('aria-labelledby','guide-title');
    dialog.innerHTML = `<header class="guide-header"><h2 id="guide-title"></h2>
      <button type="button" class="btn guide-exit">설명 종료</button>
      <p>합성 데이터로 진행하는 연습 화면입니다. 현재 앱에 입력한 데이터와 별도로 실행됩니다.</p></header>
      <iframe class="guide-frame" title="스페이스락 시뮬레이션 화면" tabindex="-1"></iframe>
      <footer class="guide-footer">
        <button type="button" class="btn guide-play">일시정지</button>
        <button type="button" class="btn guide-next">다음 단계</button>
        <output role="status">시뮬레이션을 준비하는 중입니다.</output>
        <p class="guide-caption"></p>
      </footer>`;
    const frame = dialog.querySelector('iframe');
    const title = dialog.querySelector('h2');
    const stateText = dialog.querySelector('output');
    const caption = dialog.querySelector('.guide-caption');
    const play = dialog.querySelector('.guide-play');
    const next = dialog.querySelector('.guide-next');
    const audio = new Audio();
    audio.preload = 'auto';
    const controller = new AbortController();
    const session = {index:-1, busy:false, paused:false, skipping:false, ready:false, ended:false};
    active = session;
    let tasks = [];
    let cursor = 0;
    let pointer;
    let sampleFile;
    let mark = [];
    let frameTimeout;
    let ticker;
    let gate = false;
    let printView;
    const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
    const assertOpen = () => {
      if (controller.signal.aborted) throw new DOMException('Guide closed','AbortError');
    };
    const inside = () => frame.contentDocument;
    const target = selector => {
      const item = inside().querySelector(selector);
      if (!item) throw Error('연습 화면의 해당 항목을 찾지 못했습니다. 설명을 다시 열어 주세요.');
      return item;
    };
    async function until(test, timeout = 16000) {
      const deadline = performance.now() + timeout;
      while (!test()) {
        assertOpen();
        if (performance.now() > deadline) throw Error('현재 단계의 응답이 지연됐습니다. 설명을 닫고 다시 시작해 주세요.');
        await delay(90);
      }
    }
    async function point(selectors) {
      assertOpen();
      mark.forEach(element => element.classList.remove('guide-highlight'));
      mark = selectors.map(target);
      const visible = mark[0];
      visible.scrollIntoView({block:'center',inline:'nearest'});
      mark.forEach(element => element.classList.add('guide-highlight'));
      const box = visible.getBoundingClientRect();
      pointer.style.left = (box.left + frame.contentWindow.scrollX + Math.min(box.width*.55,130)) + 'px';
      pointer.style.top = (box.top + frame.contentWindow.scrollY + box.height*.6) + 'px';
      pointer.classList.remove('guide-pulse');
      void pointer.offsetWidth;
      pointer.classList.add('guide-pulse');
      if (!session.skipping) await delay(320);
      assertOpen();
    }
    async function click(selector) {
      await point([selector]);
      const control = target(selector);
      control.click();
      if (!control.isConnected && inside().querySelector(selector)) await point([selector]);
    }
    async function input(selector,value,change = false) {
      await point([selector]);
      const field = target(selector);
      field.value=value;
      field.dispatchEvent(new frame.contentWindow.Event(change ? 'change' : 'input',{bubbles:true}));
    }
    async function paint(...selectors) { await point(selectors); }
    const read = expected => until(() => target('#takeoff').value === expected);
    const status = text => until(() => target('#out-status').textContent.includes(text));
    const report = text => until(() => target('#out-detail').textContent.includes(text));
    async function holdUntil(action) {
      gate = true;
      audio.pause();
      try { await action(); }
      finally {
        gate = false;
        if (!session.paused && !session.skipping && !audio.ended) startVoice();
      }
    }
    async function upload() {
      if (!sampleFile) throw Error('연습 파일 준비에 실패했습니다. 설명을 다시 열어 주세요.');
      const transfer = new frame.contentWindow.DataTransfer();
      transfer.items.add(sampleFile);
      await point(['#drawing']);
      const inputField = target('#drawing');
      inputField.files=transfer.files;
      inputField.dispatchEvent(new frame.contentWindow.Event('change',{bubbles:true}));
    }
    const scenes = [
      [[0,()=>click(tab(5))]],
      [[0,async()=>{await click(tab(3));await paint('#app table');}]],
      [[0,async()=>{await click(tab(4));await paint('#app .cd');}]],
      [[0,async()=>{await click(tab(8));await paint('#app .rw');}]],
      [[0,()=>click(tab(5))],[1,()=>paint('#out-item','#out-code','#out-kg')],
        [2,async()=>{await input('#out-vehicle','5',true);await paint('#out-capacity');}]],
      [[0,()=>click('#app details summary')],[1,()=>paint('#frame-mm','#panel-width','#panel-depth')]],
      [[0,()=>click('#geometry-template')]],
      [[0,async()=>{await input('#drawing-mode','geometry',true);await upload();}],
        [1,async()=>{await holdUntil(()=>read(rectangle));await paint('#drawing-result','#takeoff');}]],
      [[0,()=>paint('#drawing-result','#takeoff')],[2,()=>paint('#takeoff')]],
      [[0,()=>input('#out-project','1',true)],[1,async()=>{await input('#departure','2027-01-15T09:00');await input('#crew-count','2');}]],
      [[0,async()=>{await input('#takeoff','F01 54\nP01 24');await click('#calculate');}],
        [1,async()=>{await status('가용 재고');await paint('#out-status','#issue');}]],
      [[0,async()=>{await click('#geometry-sample');await holdUntil(()=>read(rectangle));}],
        [1,async()=>{await input('#out-vehicle','5',true);await input('#out-capacity','100');await click('#save-vehicle');await click('#calculate');}],
        [2,async()=>{await status('적재중량');await paint('#out-status');}]],
      [[0,async()=>{await input('#out-capacity','1000');await click('#save-vehicle');}],
        [1,async()=>{await input('#crew-count','3');await click('#calculate');await status('작업자 3명');await paint('#out-status');}]],
      [[0,async()=>{await input('#crew-count','2');await click('#calculate');}],
        [1,async()=>{await report('828 kg');await paint('#out-detail');}]],
      [[0,async()=>{await click('#issue');await report('출고서 0001');}],
        [1,()=>paint('#out-detail')],[2,()=>click('#print-slip')]],
      [[0,async()=>{printView?.remove();await click(tab(4));await paint('#app .rw:nth-child(3)');}],
        [0.65,async()=>{await click(tab(8));await paint('#app .rw');}],
        [1,async()=>{await click(tab(5));await click('#slips button');await report('출고서 0001');await paint('#out-detail');}]],
      [[0,async()=>{await click('#geometry-sample');await holdUntil(()=>read(rectangle));await paint('#drawing-preview canvas');}],
        [2,async()=>{await click('#sample');await holdUntil(()=>read('F01 20\nP01 18'));await paint('#takeoff');}]],
    ];

    function startVoice() {
      if (controller.signal.aborted) return;
      const url=audio.src;
      audio.play().catch(error => {
        if (error.name==='AbortError' || url!==audio.src || controller.signal.aborted || session.skipping || gate || session.ended) return;
        session.paused = true;
        play.textContent = '재생';
        stateText.textContent = '재생을 눌러 음성 안내를 시작하세요.';
      });
    }
    function fail(error) {
      if (error.name === 'AbortError' || controller.signal.aborted) return;
      session.ended = true;
      audio.pause();
      play.disabled = next.disabled = true;
      stateText.textContent = error.message;
    }
    function finish() {
      session.ended = true;
      audio.pause();
      title.textContent = '설명을 마쳤습니다';
      caption.textContent = '설명 종료를 누르면 사용 중이던 앱 화면으로 돌아갑니다.';
      stateText.textContent = '17단계 완료 · 시뮬레이션에서만 출고서를 발행했습니다.';
      play.disabled = next.disabled = true;
    }
    function chapter(index) {
      session.index=index;
      session.skipping=false;
      session.paused=false;
      cursor=0;
      const [id,name,,,durations]=GuideScenes[index];
      const starts = durations.map((_,i)=>durations.slice(0,i).reduce((sum,n)=>sum+n,0));
      tasks = scenes[index].map(([sentence,fn]) => {
        const i=Math.floor(sentence);
        return {at:starts[i]+(sentence-i)*durations[i]+.18,fn};
      });
      title.textContent = id + ' / ' + GuideScenes.length + ' · ' + name;
      caption.textContent=GuideScenes[index][3];
      stateText.textContent='음성에 맞춰 연습 화면을 조작합니다.';
      play.textContent='일시정지';
      next.textContent=index===scenes.length-1?'마지막 단계 마치기':'다음 단계';
      audio.src = new URL('guide-audio/'+id+'.mp3?v=3',assetRoot).href;
      startVoice();
    }
    async function pump() {
      if (!session.ready || session.busy || session.ended || controller.signal.aborted ||
          (session.paused && !session.skipping)) return;
      if (!session.skipping && !audio.ended && (!tasks[cursor] || audio.currentTime < tasks[cursor].at)) return;
      session.busy=true;
      try {
        while (cursor < tasks.length && (session.skipping || (!session.paused &&
            (audio.ended || audio.currentTime>=tasks[cursor].at)))) {
          await tasks[cursor++].fn();
          assertOpen();
        }
        if (cursor === tasks.length && (session.skipping || audio.ended)) {
          if (session.index===scenes.length-1) finish();
          else chapter(session.index+1);
        }
      } catch (error) { fail(error); }
      finally { session.busy=false; }
    }
    function close() {
      controller.abort();
      clearTimeout(frameTimeout);
      clearInterval(ticker);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      dialog.remove();
      active=undefined;
      entry.focus();
    }
    dialog.querySelector('.guide-exit').onclick=()=>dialog.close();
    dialog.addEventListener('close',close,{once:true});
    play.onclick=()=>{
      if (session.ended) return;
      session.paused=!session.paused;
      play.textContent=session.paused?'계속 듣기':'일시정지';
      stateText.textContent=session.paused?'일시정지했습니다.':'음성에 맞춰 연습 화면을 조작합니다.';
      if (session.paused) audio.pause();
      else if (!gate) startVoice();
    };
    next.onclick=()=>{
      if (!session.ready || session.ended) return;
      session.skipping=true;
      audio.pause();
      stateText.textContent='다음 단계에 필요한 조작을 마무리하고 있습니다.';
      pump();
    };
    frame.addEventListener('load',()=>{
      if (controller.signal.aborted) return;
      try {
        const doc=inside();
        if (!doc.documentElement.classList.contains('guide-simulation')) throw Error('연습 화면을 불러오지 못했습니다.');
        clearTimeout(frameTimeout);
        pointer=doc.createElement('div');
        pointer.className='guide-pointer';
        pointer.setAttribute('aria-hidden','true');
        doc.body.append(pointer);
        doc.addEventListener('click',event=>{
          const download=event.target.closest('a[download]');
          if (!download) return;
          event.preventDefault();
          const [header,base64]=download.href.split(',');
          if (header!=='data:image/png;base64' || !base64) return;
          const bytes=Uint8Array.from(atob(base64),char=>char.charCodeAt(0));
          sampleFile=new frame.contentWindow.File([bytes],download.download,{type:'image/png'});
          stateText.textContent='연습용 '+sampleFile.name+' 파일을 준비했습니다.';
        });
        frame.contentWindow.print=()=>{
          const text=target('.out-print').textContent;
          printView=doc.createElement('div');
          printView.className='guide-print';
          const article=doc.createElement('article');
          const heading=doc.createElement('h3');
          heading.textContent='앱에서 생성한 인쇄 내용';
          const content=doc.createElement('pre');
          content.textContent=text;
          article.append(heading,content);
          printView.append(article);
          doc.body.append(printView);
        };
        session.ready=true;
        next.disabled=false;
        pump();
      } catch (error) { fail(error); }
    },{once:true});
    frame.src=new URL('?guide=1',assetRoot).href;
    document.body.append(dialog);
    dialog.showModal();
    next.disabled=true;
    chapter(0);
    ticker=setInterval(pump,80);
    frameTimeout=setTimeout(()=>fail(Error('연습 화면을 열 수 없습니다. 설명을 닫은 뒤 다시 시도하세요.')),16000);
  }

  entry.addEventListener('click',openGuide);
})();
