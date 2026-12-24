// 自由画布的坐标变换与指针手势。位置保存在工作流中，业务连线交给回调校验。
const limit = value => Math.max(-100000,Math.min(100000,value));
const zoomLimit = scale => Math.max(.2,Math.min(2,scale));

export function createCanvas(viewport,world,lines,zoomLabel,getProject,onSave,onConnect,getConnections = null) {
  let camera = {x:24,y:24,scale:1};
  let gesture = null;
  let suppressClick = false;

  // 在视口大小的画布上画线，节点 DOM 与连线共享同一组世界坐标。
  function draw() {
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) return;
    const resolution = window.devicePixelRatio || 1;
    lines.width = Math.round(width * resolution);
    lines.height = Math.round(height * resolution);
    const context = lines.getContext('2d');
    context.scale(resolution,resolution);
    context.translate(camera.x,camera.y);
    context.scale(camera.scale,camera.scale);
    const cards = new Map([...world.children].map(card => [card.dataset.node,card]));
    const nodes = new Map(getProject().nodes.map(node => [node.id,node]));
    function path(from,x2,y2,color,dashed) {
      const card = cards.get(from.id);
      const x1 = from.position.x + card.offsetWidth;
      const y1 = from.position.y + card.offsetHeight/2;
      const bend = Math.max(42,Math.abs(x2-x1)*.48);
      context.strokeStyle = color;
      context.fillStyle = color;
      context.lineWidth = 1.7 / camera.scale;
      context.setLineDash(dashed ? [5,4] : []);
      context.beginPath();
      context.moveTo(x1,y1);
      context.bezierCurveTo(x1+bend,y1,x2-bend,y2,x2,y2);
      context.stroke();
      context.beginPath();
      context.moveTo(x2,y2);
      context.lineTo(x2-7/camera.scale,y2-4/camera.scale);
      context.lineTo(x2-7/camera.scale,y2+4/camera.scale);
      context.closePath();
      context.fill();
    }
    const connections = getConnections ? getConnections() : [...nodes.values()].map(node => ({
      from:node.parent,to:node.id,confirmed:!!nodes.get(node.parent)?.published,
    }));
    for (const edge of connections) {
      const parent = nodes.get(edge.from), node = nodes.get(edge.to);
      if (!parent || !node || !cards.has(parent.id) || !cards.has(node.id)) continue;
      const card = cards.get(node.id);
      path(parent,node.position.x,node.position.y + card.offsetHeight/2,
        edge.confirmed ? '#4d79b7' : '#91aace',!edge.confirmed);
    }
    if (gesture?.kind === 'wire' && gesture.end) {
      path(gesture.node,gesture.end.x,gesture.end.y,'#215bc1',true);
    }
  }

  function paint() {
    world.style.transform = 'translate(' + camera.x + 'px,' + camera.y + 'px) scale(' + camera.scale + ')';
    viewport.style.backgroundSize = (24 * camera.scale) + 'px ' + (24 * camera.scale) + 'px';
    viewport.style.backgroundPosition = camera.x + 'px ' + camera.y + 'px';
    zoomLabel.textContent = Math.round(camera.scale * 100) + '%';
    draw();
  }

  function remember() {
    getProject().view = {...camera};
    onSave();
  }

  function fit(persist = true) {
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) return;
    const nodes = getProject().nodes;
    if (!nodes.length) camera = {x:24,y:24,scale:1};
    else {
      const minX = Math.min(...nodes.map(node => node.position.x));
      const minY = Math.min(...nodes.map(node => node.position.y));
      const maxX = Math.max(...nodes.map(node => node.position.x + 190));
      const maxY = Math.max(...nodes.map(node => node.position.y + 90));
      const scale = Math.min(1,zoomLimit(Math.min((width - 52)/(maxX - minX),(height - 52)/(maxY - minY))));
      camera = {x:limit((width - (maxX-minX)*scale)/2-minX*scale),y:limit((height - (maxY-minY)*scale)/2-minY*scale),scale};
    }
    paint();
    if (persist) remember();
  }

  function restore() {
    const view = getProject().view;
    if (view) {
      camera = {...view};
      paint();
    } else fit(false);
  }

  function relative(event) {
    const frame = viewport.getBoundingClientRect();
    return {x:event.clientX-frame.left,y:event.clientY-frame.top};
  }

  // 把屏幕上的点击位置转换为节点坐标，保证缩放后右键新建位置正确。
  function atPoint(point = {x:viewport.clientWidth/2,y:viewport.clientHeight/2}) {
    return {x:Math.round((point.x-camera.x)/camera.scale),
      y:Math.round((point.y-camera.y)/camera.scale)};
  }

  function zoom(factor,point = {x:viewport.clientWidth/2,y:viewport.clientHeight/2}) {
    const scale = zoomLimit(camera.scale * factor);
    camera.x = limit(point.x-(point.x-camera.x)*scale/camera.scale);
    camera.y = limit(point.y-(point.y-camera.y)*scale/camera.scale);
    camera.scale = scale;
    paint();
    remember();
  }

  function setPosition(card,node) {
    card.style.left = node.position.x + 'px';
    card.style.top = node.position.y + 'px';
  }

  viewport.addEventListener('wheel',event => {
    event.preventDefault();
    zoom(Math.exp(-event.deltaY * .0015),relative(event));
  },{passive:false});

  // 根据起点区分拖节点、拖连接点和平移；超过阈值后才抑制点击。
  viewport.addEventListener('pointerdown',event => {
    if (!event.isPrimary || (event.button !== 0 && event.button !== 1)) return;
    const card = event.target.closest('.game-node');
    const node = card ? getProject().nodes.find(item => item.id === card.dataset.node) : null;
    const wire = event.button === 0 && node && event.target.closest('.game-handle');
    const kind = wire ? 'wire' : node && event.button === 0 ? 'move' : 'pan';
    suppressClick = false;
    gesture = {id:event.pointerId,kind,node,card,start:relative(event),
      origin:{...(kind === 'move' ? node.position : camera)},moved:false,end:null};
    if (kind !== 'move') {
      event.preventDefault();
      viewport.setPointerCapture(event.pointerId);
    }
  });

  viewport.addEventListener('pointermove',event => {
    if (gesture?.id !== event.pointerId) return;
    const point = relative(event);
    const dx = point.x-gesture.start.x, dy = point.y-gesture.start.y;
    if (!gesture.moved && Math.hypot(dx,dy) < 4) return;
    if (!gesture.moved) {
      gesture.moved = true;
      viewport.setPointerCapture(event.pointerId);
      viewport.classList.add('game-canvas-active');
    }
    if (gesture.kind === 'move') {
      gesture.node.position = {x:limit(Math.round(gesture.origin.x+dx/camera.scale)),
        y:limit(Math.round(gesture.origin.y+dy/camera.scale))};
      setPosition(gesture.card,gesture.node);
      draw();
    } else if (gesture.kind === 'pan') {
      camera.x = limit(gesture.origin.x+dx);
      camera.y = limit(gesture.origin.y+dy);
      paint();
    } else {
      gesture.end = {x:(point.x-camera.x)/camera.scale,y:(point.y-camera.y)/camera.scale};
      draw();
    }
  });

  function finish(event) {
    if (gesture?.id !== event.pointerId) return;
    const {kind,node,moved} = gesture;
    gesture = null;
    viewport.classList.remove('game-canvas-active');
    if (!moved) return;
    suppressClick = kind === 'move';
    if (kind === 'wire') {
      const target = event.type === 'pointerup' &&
        document.elementFromPoint(event.clientX,event.clientY)?.closest('.game-node');
      if (target) onConnect(node,target.dataset.node);
      draw();
    } else remember();
  }
  viewport.addEventListener('pointerup',finish);
  viewport.addEventListener('pointercancel',finish);
  viewport.addEventListener('click',event => {
    if (!suppressClick || event.detail === 0) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  },true);
  viewport.addEventListener('keydown',event => {
    if (event.target !== viewport) return;
    const offsets = {ArrowLeft:[40,0],ArrowRight:[-40,0],ArrowUp:[0,40],ArrowDown:[0,-40]};
    if (!Object.hasOwn(offsets,event.key)) return;
    event.preventDefault();
    const [x,y] = offsets[event.key];
    camera.x = limit(camera.x+x);
    camera.y = limit(camera.y+y);
    paint();
    remember();
  });
  new ResizeObserver(paint).observe(viewport);
  return {draw,fit,restore,zoom,setPosition,atPoint};
}
