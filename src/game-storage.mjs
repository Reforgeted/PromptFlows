// 本机存储客户端。浏览器缓存暂存待同步改动，服务器修订号防止旧页面覆盖新版。
export function createWorkspaceStorage(id,onStatus,scope = '') {
  const endpoint = '/api/' + (scope ? scope + '/' : '') + 'workspaces/' + encodeURIComponent(id);
  const cacheKey = 'promptflows.disk-cache.' + (scope ? scope + '.' : '') + id;
  let revision = 0;
  let state = null;
  let dirty = false;
  let paused = false;
  let conflict = false;
  let running = null;
  let timer;
  let generation = 0;
  let checkpoint = '';
  let ready = false;

  function cache() {
    try { localStorage.setItem(cacheKey,JSON.stringify({state,revision,pending:dirty})); } catch {}
  }
  async function request(path = '',options = {}) {
    const response = await fetch(endpoint + path,{...options,signal:AbortSignal.timeout(12000)});
    const body = await response.json();
    if (!response.ok) {
      const error = new Error(body.error || '本机保存失败。');
      error.conflict = response.status === 409;
      throw error;
    }
    return body;
  }
  function errorStatus(error) {
    conflict = !!error.conflict;
    onStatus(error.message || '无法连接本机存储，改动已保留在当前页面。',true,conflict);
  }
  // 优先读取本机数据。待同步缓存若基于旧修订，保留缓存并暂停写入供用户处理。
  async function open(fallback) {
    let cached;
    try { cached = JSON.parse(localStorage.getItem(cacheKey)); } catch {}
    try {
      const remote = await request();
      revision = remote.revision;
      state = remote.state || fallback;
      ready = true;
      if (cached?.pending && cached.state) {
        if (cached.revision === revision) {
          state = cached.state;
          dirty = true;
        } else {
          state = cached.state;
          paused = true;
          errorStatus({message:'本页有未同步缓存，本机已有其他修改。请导出本页备份，再加载本机版本。',conflict:true});
        }
      } else if (!remote.state) dirty = true;
      if (!paused) {
        onStatus(dirty ? '正在将工作流保存到本机…' : '已从本机加载工作流',false,false);
        if (dirty) await flush();
        cache();
      }
      return {state,remoteExists:!!remote.state};
    } catch (error) {
      state = cached?.state || fallback;
      paused = true;
      dirty = true;
      errorStatus(error);
      return {state,remoteExists:false};
    }
  }
  // UI 可连续编辑，短时间内的变动合并到队列，flush 负责实际持久化。
  function stage(next) {
    state = structuredClone(next);
    dirty = true;
    generation++;
    cache();
    clearTimeout(timer);
    if (!paused) {
      onStatus('正在保存工作流到本机…',false,false);
      timer = setTimeout(() => flush().catch(() => {}),250);
    }
    return true;
  }
  // 单次只允许一个写请求。请求期间的新改动由 generation 检出并继续保存。
  async function flush(reason = '') {
    if (reason) checkpoint = reason;
    clearTimeout(timer);
    if (paused) throw Error('本机保存暂停，请重试或加载本机版本。');
    if (running) {
      await running;
      if (dirty || checkpoint) return flush();
      return;
    }
    running = (async () => {
      try {
        while (dirty || checkpoint) {
          const version = generation;
          const savedState = structuredClone(state);
          const requestedCheckpoint = checkpoint;
          checkpoint = '';
          try {
            const result = await request('',{method:'PUT',headers:{'Content-Type':'application/json'},
              body:JSON.stringify({revision,state:savedState,checkpoint:!!requestedCheckpoint,reason:requestedCheckpoint})});
            revision = result.revision;
            dirty = version !== generation;
            cache();
            onStatus(dirty ? '正在保存工作流到本机…' : '工作流已保存到本机',false,false);
          } catch (error) {
            checkpoint ||= requestedCheckpoint;
            throw error;
          }
        }
      } catch (error) {
        dirty = true;
        paused = true;
        cache();
        errorStatus(error);
        throw error;
      }
    })();
    try { await running; } finally { running = null; }
  }
  // 写入结果不确定时仍保留修订校验，不能用重试绕过其他页面的更新。
  async function retry() {
    if (conflict) throw Error('请先导出本页改动，再加载本机版本。');
    const remote = await request();
    if (!ready) {
      if (remote.state && JSON.stringify(remote.state) !== JSON.stringify(state)) {
        conflict = true;
        errorStatus({message:'本机已有工作流，请先导出本页改动，再加载本机版本。',conflict:true});
        throw Error('本机已有其他数据。');
      }
      revision = remote.revision;
      ready = true;
    }
    paused = false;
    return flush();
  }
  async function remote() {
    const data = await request();
    localStorage.removeItem(cacheKey);
    return data.state;
  }
  return {open,stage,flush,retry,remote,
    backups:() => request('/backups'),backup:id => request('/backups/' + id),
    value:() => structuredClone(state),revision:() => revision};
}
