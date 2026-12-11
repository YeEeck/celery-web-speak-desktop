const picker = window.applicationAudioPicker
const sourcesElement = document.querySelector('#sources')
const statusElement = document.querySelector('#status')
const shareButton = document.querySelector('#share')
const refreshButton = document.querySelector('#refresh')
let selectedToken = null
let loading = false

document.querySelector('#close-picker').addEventListener('click', cancel)
document.querySelector('#cancel').addEventListener('click', cancel)
refreshButton.addEventListener('click', loadSources)
shareButton.addEventListener('click', chooseSelected)

void loadSources()

async function loadSources() {
  if (loading) return
  loading = true
  selectedToken = null
  shareButton.disabled = true
  refreshButton.disabled = true
  sourcesElement.replaceChildren()
  statusElement.textContent = '正在查找窗口...'
  try {
    const result = await picker.getSources()
    if (result.sources.length === 0) {
      // 区分两种空态：枚举为空说明 Chromium 没列出窗口；枚举到了却为空说明候选被排除。
      // 两者成因不同，文案不应混为一谈。
      statusElement.textContent = result.enumerated === 0
        ? '没有找到可共享的窗口。若目标窗口已最小化，请先还原后重试。'
        : '找到的窗口都不可共享，请刷新后重试。'
      return
    }
    statusElement.textContent = ''
    sourcesElement.replaceChildren(...result.sources.map(createSourceButton))
  } catch {
    statusElement.textContent = '无法获取应用窗口'
  } finally {
    loading = false
    refreshButton.disabled = false
  }
}

function createSourceButton(source) {
  const button = document.createElement('button')
  button.className = 'source'
  button.type = 'button'
  button.role = 'option'
  button.ariaSelected = 'false'
  button.title = source.title
  button.dataset.token = source.token

  const thumbnail = document.createElement('span')
  thumbnail.className = 'thumbnail'
  if (source.thumbnailDataUrl) {
    const image = document.createElement('img')
    image.src = source.thumbnailDataUrl
    image.alt = ''
    thumbnail.append(image)
  } else {
    // 最小化窗口常常没有缩略图，但仍然是可采集的有效来源，不能因此隐藏或禁用。
    const placeholder = document.createElement('span')
    placeholder.className = 'thumbnail-placeholder'
    placeholder.textContent = '无预览'
    thumbnail.append(placeholder)
  }

  const label = document.createElement('span')
  label.className = 'source-label'
  if (source.appIconDataUrl) {
    const icon = document.createElement('img')
    icon.className = 'app-icon'
    icon.src = source.appIconDataUrl
    icon.alt = ''
    label.append(icon)
  } else {
    const placeholder = document.createElement('span')
    placeholder.className = 'app-icon-placeholder'
    label.append(placeholder)
  }
  const text = document.createElement('span')
  text.className = 'source-text'
  const title = document.createElement('span')
  title.className = 'source-title'
  title.textContent = source.title
  text.append(title)
  if (source.appName && source.appName !== source.title) {
    // 播放器等窗口标题会随内容变化，应用名提供稳定身份。
    const appName = document.createElement('span')
    appName.className = 'source-app-name'
    appName.textContent = source.appName
    text.append(appName)
  }
  label.append(text)
  button.append(thumbnail, label)
  button.addEventListener('click', () => select(button, source.token))
  button.addEventListener('dblclick', () => {
    select(button, source.token)
    void chooseSelected()
  })
  return button
}

function select(button, token) {
  selectedToken = token
  for (const source of sourcesElement.querySelectorAll('.source')) {
    source.ariaSelected = String(source === button)
  }
  shareButton.disabled = false
}

async function chooseSelected() {
  if (!selectedToken) return
  shareButton.disabled = true
  try {
    await picker.choose(selectedToken)
  } catch {
    statusElement.textContent = '所选窗口已不可用，请刷新后重试'
    shareButton.disabled = false
  }
}

function cancel() {
  void picker.cancel()
}

