import type { BrowserWindow } from 'electron'

/**
 * 失焦关闭之后仍然把下一次按下算作"结束本次打开"的时间窗口。
 *
 * 点击标题栏的三点按钮会先激活父窗口，已打开的菜单随即因失焦关闭；同一次按下的
 * click 之后才到达主进程。没有这段宽限，那次点击会被当成新的打开请求，用户看到
 * 的就是菜单"短暂消失后又重复出现"。宽限只覆盖同一次按下，超出即视为新的打开意图。
 */
export const MENU_TOGGLE_GRACE_MS = 300

/** 菜单会话的结束原因。只有 blur 会开启按下宽限，其余原因之后的点击都应重新打开。 */
export type MenuCloseReason = 'blur' | 'command' | 'toggle' | 'external'

/**
 * 一次"更多"按钮按下应当做什么。
 *
 * - open：当前没有菜单会话，读取菜单状态并创建菜单窗口。
 * - dismiss：会话已打开或正在读取状态，关闭它；window 为 null 表示窗口尚未创建。
 * - swallow：菜单刚刚被这次按下引发的失焦关闭，什么也不做。
 */
export type MenuPressAction =
  | { kind: 'open' }
  | { kind: 'dismiss'; window: BrowserWindow | null }
  | { kind: 'swallow' }

export interface MenuToggleDependencies {
  now?: () => number
  graceMs?: number
}

type MenuPhase = 'closed' | 'opening' | 'open'

/**
 * 应用菜单的唯一会话状态。
 *
 * 菜单是主进程创建的独立窗口，渲染层只报告"按下了更多按钮"，不携带打开或关闭的
 * 意图；打开与关闭由这里的会话状态裁决。读取菜单状态需要异步访问配置与注册表，
 * 这段空窗也归入 opening，因此连续点击不会叠出两个菜单窗口。
 */
export class MenuToggle {
  private phase: MenuPhase = 'closed'
  private menu: BrowserWindow | null = null
  private blurredAt: number | null = null
  private readonly now: () => number
  private readonly graceMs: number

  constructor(dependencies: MenuToggleDependencies = {}) {
    this.now = dependencies.now ?? Date.now
    this.graceMs = dependencies.graceMs ?? MENU_TOGGLE_GRACE_MS
  }

  press(): MenuPressAction {
    const blurredAt = this.blurredAt
    this.blurredAt = null

    if (this.phase !== 'closed') {
      const menu = this.menu
      this.phase = 'closed'
      this.menu = null
      return { kind: 'dismiss', window: menu }
    }
    if (blurredAt !== null && this.now() - blurredAt <= this.graceMs) return { kind: 'swallow' }

    this.phase = 'opening'
    return { kind: 'open' }
  }

  /** 菜单窗口已创建：opening 收敛为 open。 */
  attach(menu: BrowserWindow): void {
    this.phase = 'open'
    this.menu = menu
  }

  /** 结束会话，返回仍需要销毁的窗口（尚未创建或已销毁时为 null）。 */
  close(reason: MenuCloseReason): BrowserWindow | null {
    const menu = this.menu
    this.phase = 'closed'
    this.menu = null
    this.blurredAt = reason === 'blur' ? this.now() : null
    return menu
  }

  /** 是否仍在为一次已受理的打开读取状态。 */
  isOpening(): boolean {
    return this.phase === 'opening'
  }

  activeWindow(): BrowserWindow | null {
    return this.menu
  }
}
