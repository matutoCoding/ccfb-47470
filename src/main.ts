/** 入口：等待 IndexedDB 工程加载（或种子落库）后挂载应用外壳。 */
import './styles.css';
import { store } from './app/store';
import { mountShell } from './app/shell';

const app = document.getElementById('app');
if (!app) throw new Error('#app 根节点缺失');

store.ready
  .catch((err) => console.warn('store 初始化异常，使用内存种子', err))
  .then(() => {
    mountShell(app);
    // 暴露到控制台便于自动化验收/调试
    (window as unknown as Record<string, unknown>).__wirefly = { store };
    console.info('%cWireFly 舞台威亚安全系统已启动', 'color:#5b8cff;font-weight:bold');
  });
