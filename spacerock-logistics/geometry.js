const DrawingGeometry = (() => {
  const defaults = {frameCode:'F01', panelCode:'P01', frameMm:2000, panelWidthMm:1000, panelDepthMm:1000};

  function sample() {
    const image = Object.assign(document.createElement('canvas'), {width:820, height:600});
    const ctx = image.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, image.width, image.height);
    ctx.strokeStyle = ctx.fillStyle = '#111';
    ctx.lineWidth = 3;
    ctx.strokeRect(190, 126, 540, 360);
    ctx.beginPath();
    ctx.moveTo(460, 126); ctx.lineTo(460, 486);
    ctx.moveTo(190, 306); ctx.lineTo(730, 306);
    ctx.stroke();
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('W 6000 mm', 460, 94);
    ctx.fillText('L 4000 mm', 94, 313);
    return image;
  }

  function straightLines(dark, width, height, horizontal) {
    const along = horizontal ? width : height;
    const across = horizontal ? height : width;
    const minimum = Math.max(24, along * .13);
    const lines = [];
    for (let fixed = 0; fixed < across; fixed++) {
      let start = -1;
      let last = -1;
      for (let point = 0; point <= along + 2; point++) {
        const pixel = point < along && dark[horizontal ? fixed * width + point : point * width + fixed];
        if (pixel) {
          if (start < 0) start = point;
          last = point;
        } else if (start >= 0 && point - last > 2) {
          if (last - start >= minimum) {
            const previous = lines.findLast(line => fixed - line.last <= 1 &&
              Math.abs(line.start - start) <= 4 && Math.abs(line.end - last) <= 4);
            if (previous) {
              previous.last = fixed;
              previous.at = (previous.first + fixed) / 2;
            } else {
              lines.push({first:fixed, last:fixed, at:fixed, start, end:last});
            }
          }
          start = -1;
        }
      }
    }
    return lines;
  }

  function footprints(image) {
    const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
    const scan = Object.assign(document.createElement('canvas'), {
      width:Math.round(image.width * scale), height:Math.round(image.height * scale),
    });
    const ctx = scan.getContext('2d', {willReadFrequently:true});
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, scan.width, scan.height);
    ctx.drawImage(image, 0, 0, scan.width, scan.height);
    const {width, height} = scan;
    const {data} = ctx.getImageData(0, 0, width, height);
    const dark = new Uint8Array(width * height);
    for (let i = 0; i < dark.length; i++) dark[i] = data[i * 4] * .299 + data[i * 4 + 1] * .587 + data[i * 4 + 2] * .114 < 146;
    const horizontal = straightLines(dark, width, height, true);
    const vertical = straightLines(dark, width, height, false);
    if (horizontal.length > 100 || vertical.length > 100) throw Error('선이 너무 많습니다. 하나의 직교 배치만 잘라 올리세요.');
    const near = (a,b) => Math.abs(a-b) <= Math.max(4, Math.max(width,height) * .006);
    const spans = (line,a,b) => near(line.start,a) && near(line.end,b);
    const result = [];
    for (const top of horizontal) {
      for (const bottom of horizontal) {
        if (bottom.at - top.at < Math.max(25, height * .1) || !spans(bottom, top.start, top.end)) continue;
        const upright = vertical.filter(line => spans(line, top.at, bottom.at));
        const left = upright.find(line => near(line.at, top.start));
        const right = upright.find(line => near(line.at, top.end));
        if (!left || !right) continue;
        const x = upright.filter(line => line.at >= left.at && line.at <= right.at).map(line => line.at / scale);
        const y = horizontal.filter(line => line.at >= top.at && line.at <= bottom.at && spans(line,left.at,right.at))
          .map(line => line.at / scale);
        result.push({x, y});
      }
    }
    function hasUnsupportedLines(shape) {
      const x = shape.x.map(at => at * scale), y = shape.y.map(at => at * scale);
      const left = Math.ceil(x[0]), right = Math.floor(x.at(-1));
      const top = Math.ceil(y[0]), bottom = Math.floor(y.at(-1));
      const mask = new Uint8Array(width * height);
      const skipX = Uint8Array.from({length:width}, (_,column) => x.some(at => Math.abs(at-column) < 6));
      const skipY = Uint8Array.from({length:height}, (_,row) => y.some(at => Math.abs(at-row) < 6));
      for (let row = top; row <= bottom; row++) {
        if (skipY[row]) continue;
        for (let col = left; col <= right; col++) {
          const index = row * width + col;
          if (!skipX[col]) mask[index] = dark[index];
        }
      }
      const minimum = Math.max(23, Math.min(right-left,bottom-top)*.16);
      for (let row = top; row <= bottom; row++) {
        for (let col = left; col <= right; col++) {
          const index = row * width + col;
          if (!mask[index]) continue;
          const queue = [index];
          mask[index] = 0;
          let minX=col, maxX=col, minY=row, maxY=row;
          for (let i=0; i<queue.length; i++) {
            const next = queue[i];
            const cx = next % width, cy = Math.floor(next / width);
            minX=Math.min(minX,cx); maxX=Math.max(maxX,cx);
            minY=Math.min(minY,cy); maxY=Math.max(maxY,cy);
            if (maxX-minX > minimum || maxY-minY > minimum) return true;
            for (let dy=-1;dy<=1;dy++) {
              for (let dx=-1;dx<=1;dx++) {
                const neighbor = next + dy*width + dx;
                if (!mask[neighbor]) continue;
                mask[neighbor]=0;
                queue.push(neighbor);
              }
            }
          }
        }
      }
      return false;
    }
    return {result, hasUnsupportedLines};
  }

  function mm(value, unit) {
    const number = Number(value.replace(/,/g,''));
    return number * ({mm:1, cm:10, m:1000}[unit?.toLowerCase()] ?? 1);
  }

  function dimensions(data, shape) {
    const left = shape.x[0];
    const right = shape.x.at(-1);
    const top = shape.y[0];
    const bottom = shape.y.at(-1);
    const wide = right - left, high = bottom - top;
    const horizontal = new Set(), vertical = new Set();
    const lines = (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines));
    for (const line of lines) {
      const match = line.text.trim().match(/^(?:(W(?:IDTH)?|L(?:ENGTH)?|H(?:EIGHT)?|D(?:EPTH)?)\s*[:=]?\s*)?([0-9][0-9,]*(?:\.[0-9]+)?)\s*(mm|cm|m)?$/i);
      if (!match) continue;
      const value = mm(match[2], match[3]);
      if (!(value >= 100 && value <= 200000)) continue;
      const {x0,x1,y0,y1} = line.bbox;
      const x = (x0 + x1) / 2, y = (y0 + y1) / 2;
      const above = x > left + .18 * wide && x < right - .18 * wide &&
        ((y < top && top-y < .38*high) || (y > bottom && y-bottom < .38*high));
      const beside = y > top + .18 * high && y < bottom - .18 * high &&
        ((x < left && left-x < .55*wide) || (x > right && x-right < .55*wide));
      if (above && (!match[1] || /^W/i.test(match[1]))) horizontal.add(value);
      if (beside && (!match[1] || /^[LHD]/i.test(match[1]))) vertical.add(value);
    }
    if (horizontal.size !== 1 || vertical.size !== 1) return null;
    const [widthMm] = horizontal, [depthMm] = vertical;
    if (Math.abs((widthMm/depthMm)/(wide/high) - 1) > .12) return null;
    return {widthMm, depthMm};
  }

  function calculate(image, ocr, rule) {
    if (![rule.frameCode, rule.panelCode].every(code => /^[A-Z][0-9]{2}$/.test(code)) ||
       ![rule.frameMm, rule.panelWidthMm, rule.panelDepthMm].every(value => Number.isSafeInteger(value) && value >= 100 && value <= 20000)) {
      throw Error('형상 산출 기준에서 자재 코드와 부재 규격(100~20,000mm)을 확인하세요.');
    }
    const {result:shapes,hasUnsupportedLines} = footprints(image);
    const matches = shapes.flatMap(shape => {
      const size = dimensions(ocr,shape);
      return size ? [{shape,...size}] : [];
    });
    if (matches.length !== 1) {
      throw Error(matches.length ? '치수와 일치하는 외곽이 여러 개입니다. 한 배치만 잘라 올리세요.' :
        '직교 외곽과 가로·세로 치수를 함께 확인하지 못했습니다. 외곽 위·아래에 가로 치수, 왼쪽·오른쪽에 가로로 쓴 세로 치수가 보이게 잘라 올리세요.');
    }
    const {shape,widthMm,depthMm}=matches[0];
    if (hasUnsupportedLines(shape)) throw Error('외곽 안에 비직교선 또는 일부 구간만 연결된 선이 있습니다. 전체 폭을 가로지르는 직교 격자만 산출할 수 있습니다.');
    const spans = (axis,total) => axis.slice(1).map((point,index) =>
      Math.round((point-axis[index])/(axis.at(-1)-axis[0])*total));
    const baysX = spans(shape.x,widthMm), baysY = spans(shape.y,depthMm);
    const pieces = (bays,size) => bays.reduce((sum, span) => sum + Math.ceil(span/size),0);
    const frames = shape.y.length * pieces(baysX,rule.frameMm) + shape.x.length * pieces(baysY,rule.frameMm);
    const panels = pieces(baysX,rule.panelWidthMm) * pieces(baysY,rule.panelDepthMm);
    const quantities = new Map([[rule.frameCode,frames]]);
    quantities.set(rule.panelCode,(quantities.get(rule.panelCode) ?? 0) + panels);
    if (Array.from(quantities.values()).some(qty => qty > 9999)) throw Error('산출 수량이 품목당 9,999개를 초과합니다. 배치를 나누세요.');
    return {
      raw:Array.from(quantities, ([code,qty]) => code + ' ' + qty).join('\n'),
      description:'직교 형상 ' + widthMm + ' × ' + depthMm + ' mm · ' + baysX.length + ' × ' + baysY.length +
        ' 구획\n프레임 ' + rule.frameCode + ' ' + rule.frameMm + ' mm × ' + frames +
        '개 · 패널 ' + rule.panelCode + ' ' + rule.panelWidthMm + ' × ' + rule.panelDepthMm + ' mm × ' + panels + '개',
      shape,
    };
  }
  return {sample, calculate, defaults};
})();
