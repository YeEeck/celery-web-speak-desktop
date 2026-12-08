import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  workers: 1,
  reporter: 'line',
  use: {
    trace: 'retain-on-failure',
    // 菜单入场动画在“减少动态效果”下会直接呈现终态；固定成 no-preference，
    // 断言才不会随运行机器的辅助功能设置摆动。
    reducedMotion: 'no-preference',
  },
})
