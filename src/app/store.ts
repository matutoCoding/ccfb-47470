/**
 * 应用状态：持有当前 Project，提供修改/持久化/订阅。
 * 所有页面共享同一个 store 单例；编辑经 update() 提交（+revision、防抖写 IDB、通知）。
 */
import type { Project } from '../core/types';
import { createDefaultProject } from '../core/seed';
import { loadProject, saveProject } from '../core/db';

type Listener = () => void;

class ProjectStore {
  project: Project;
  ready: Promise<void>;
  private listeners = new Set<Listener>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving = false;

  constructor() {
    this.project = createDefaultProject(); // 首帧先用种子渲染，IDB 加载后替换
    this.ready = this.init();
  }

  private async init(): Promise<void> {
    try {
      const loaded = await loadProject();
      if (loaded && loaded.theater && loaded.show) {
        this.project = loaded;
        this.emit();
      } else {
        await saveProject(this.project);
      }
    } catch (err) {
      // IndexedDB 不可用（隐私模式等）时退化为内存模式
      console.warn('[store] IndexedDB 不可用，使用内存模式', err);
    }
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /** 正式修改：变更数据、版本号、防抖持久化、通知订阅者 */
  update(mut: (p: Project) => void): void {
    mut(this.project);
    this.project.revision += 1;
    this.project.updatedAt = new Date().toISOString();
    this.scheduleSave();
    this.emit();
  }

  /** 拖拽过程中的高频静默修改：只改数据+版本+调度保存，不触发 UI 重渲染 */
  updateSilent(mut: (p: Project) => void): void {
    mut(this.project);
    this.project.revision += 1;
    this.project.updatedAt = new Date().toISOString();
    this.scheduleSave();
  }

  /** 拖拽结束等时机：通知 + 立即保存 */
  commit(): void {
    this.emit();
    void this.saveNow();
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.saveNow(), 700);
  }

  async saveNow(): Promise<void> {
    if (this.saving) return;
    this.saving = true;
    try {
      await saveProject(this.project);
    } catch (err) {
      console.warn('[store] 保存失败', err);
    } finally {
      this.saving = false;
    }
  }

  /** 恢复内置示例数据 */
  async resetToSeed(): Promise<void> {
    this.project = createDefaultProject();
    await saveProject(this.project);
    this.emit();
  }

  /** 导入外部工程 */
  async replace(p: Project): Promise<void> {
    p.revision = (this.project.revision ?? 1) + 1;
    p.updatedAt = new Date().toISOString();
    this.project = p;
    await saveProject(p);
    this.emit();
  }
}

export const store = new ProjectStore();

export type RouteId = 'theater' | 'points' | 'winches' | 'choreo' | 'audience' | 'report';

export const ROUTES: Array<{ id: RouteId; path: string; label: string; icon: string; desc: string }> = [
  { id: 'theater', path: '#/theater', label: '剧场建模', icon: '🏛', desc: '台口 / 栅顶 / 灯杆 / 包厢尺寸' },
  { id: 'points', path: '#/points', label: '吊点管理', icon: '⚓', desc: '吊点位置与额定载荷' },
  { id: 'winches', path: '#/winches', label: '绞车曲线', icon: '⚙', desc: '速度 / 加速度 / 行程与运行曲线' },
  { id: 'choreo', path: '#/choreo', label: '飞行编排', icon: '🎭', desc: '关键帧 / 绳长反解 / 实时间距' },
  { id: 'audience', path: '#/audience', label: '观众视角', icon: '👁', desc: '任意座位预演与绳可见性' },
  { id: 'report', path: '#/report', label: '安全报告', icon: '🛡', desc: '校核汇总 / 自检 / 导出' },
];

export function currentRoute(): RouteId {
  const hash = window.location.hash.replace(/^#\//, '').split('?')[0];
  return (ROUTES.find((r) => r.id === hash)?.id ?? 'choreo') as RouteId;
}

export function navigate(route: RouteId): void {
  window.location.hash = `#/${route}`;
}
