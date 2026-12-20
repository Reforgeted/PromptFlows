import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceStorage} from '../game-storage.mjs';

function setup(initial = {project:{name:'initial'}}) {
  const values = new Map();
  globalThis.localStorage = {
    getItem:key => values.get(key) || null,
    setItem:(key,value) => values.set(key,value),
    removeItem:key => values.delete(key),
  };
  let remote = {revision:1,state:initial};
  const writes = [];
  let waitForWrite = null;
  globalThis.fetch = async (url,options = {}) => {
    if (!options.method) return {ok:true,json:async () => structuredClone(remote)};
    const data = JSON.parse(options.body);
    writes.push(data);
    if (waitForWrite) {
      const barrier = waitForWrite;
      waitForWrite = null;
      barrier.started();
      await barrier.promise;
    }
    if (data.revision !== remote.revision) return {
      ok:false,status:409,json:async () => ({error:'另一个页面已更新工作区。'}),
    };
    remote = {revision:remote.revision+1,state:data.state};
    return {ok:true,json:async () => ({revision:remote.revision})};
  };
  return {values,writes,get:() => remote,set:value => remote=value,
    blockNext:barrier => waitForWrite=barrier};
}
test('save queue preserves edits made while an older request is in flight',async () => {
  const server = setup();
  const storage = createWorkspaceStorage('queue',() => {});
  await storage.open({});
  let release,started;
  const began = new Promise(resolve => started=resolve);
  server.blockNext({promise:new Promise(resolve => release=resolve),started});
  storage.stage({project:{name:'first'}});
  const first = storage.flush();
  await began;
  storage.stage({project:{name:'second'}});
  release();
  await first;
  assert.equal(server.get().state.project.name,'second');
  assert.deepEqual(server.writes.map(write => write.revision),[1,2]);
});
test('conflicting writes pause and retain local edits for export',async () => {
  const server = setup();
  let failed;
  const storage = createWorkspaceStorage('conflict',(...status) => failed=status);
  await storage.open({});
  server.set({revision:2,state:{project:{name:'remote'}}});
  storage.stage({project:{name:'local'}});
  await assert.rejects(storage.flush(),/另一个页面/);
  assert.equal(server.get().state.project.name,'remote');
  assert.equal(storage.value().project.name,'local');
  assert.equal(failed[2],true);
  const cached = JSON.parse(server.values.get('promptflows.disk-cache.conflict'));
  assert.equal(cached.pending,true);
});
test('checkpoint requests persist the whole current workspace with the reason',async () => {
  const server = setup();
  const storage = createWorkspaceStorage('backup',() => {});
  await storage.open({});
  storage.stage({project:{name:'named'},history:[{id:'one'}]});
  await storage.flush('保存工作流：named');
  assert.equal(server.writes[0].checkpoint,true);
  assert.equal(server.writes[0].reason,'保存工作流：named');
  assert.equal(server.get().state.history[0].id,'one');
});
