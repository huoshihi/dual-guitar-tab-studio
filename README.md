<div align="center">

# 🎸 雙吉他練習室 ｜ Dual Guitar TAB Studio

**丟入任意音樂、YouTube 連結、MIDI 或 Guitar Pro 譜檔，自動生成與原曲同步的互動式雙電吉他六線譜（TAB）練習室**

![Python](https://img.shields.io/badge/Python-3.10+-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Backend-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React_18-TypeScript_+_Vite-61DAFB?logo=react&logoColor=black)
![Demucs](https://img.shields.io/badge/Demucs-6--Stem_CUDA_GPU-56EBCE?style=flat)
![WebAudio](https://img.shields.io/badge/Web_Audio-Real--Time_Synth-FFBA76?style=flat)

<br/>

![Dual Guitar TAB Studio Preview](docs/preview.png)

</div>

---

## ✨ 專案特色

### 1. 互動式 6 弦雙吉他 TAB 練習室
- **雙聲部高解析度畫布**：上方青綠色 **`主電吉他 LEAD`**（旋律・單音）、下方橘黃色 **`副電吉他 RHYTHM`**（和弦・節奏），採用 **2 個當前小節 + 右側 1 個淡化預覽小節** 視窗，方便提前看下一小節把位。
- **60fps 同步發光指針 & 點譜跳拍**：金色播放線隨原曲流暢推進，直接點擊譜面任意位置即可跳至該拍。
- **專為練琴設計的控制列**：
  - `0.5×` / `0.65×` / `0.75×` / `0.85×` / `1×` 變速不變調
  - 段落選單跳轉（開場／主歌／副歌／Solo／尾奏）與 `上兩小節`／`下兩小節`
  - `循環本段` 與 `循環兩小節`（單鍵切換反覆苦練特定樂句）
- **7 種播放混音組合 + 原曲消吉他伴奏**：
  - 自由切換 `原曲＋主吉他`、`原曲＋副吉他`、`原曲＋雙吉他`、`只聽原曲`、`只聽雙吉他`、`只聽主吉他`、`只聽副吉他`
  - 3 段音量比重（`原曲為主` / `均衡` / `吉他突出`）與 `雙吉他譜` / `主吉他譜` / `副吉他譜` 檢視切換
  - 使用 AI 精準模式分析的歌曲會自動產生 **`消吉他伴奏（Minus-Guitar）`** 音軌，讓你像真樂團一樣直接彈進去！

### 2. 四種音樂匯入方式

| 來源類型 | 支援格式 | 處理方式 |
|---|---|---|
| 🎵 **本地音檔** | `.mp3` `.wav` `.m4a` `.flac` `.ogg` `.aac` `.webm` | 自動抓 BPM、段落、和弦與主旋律，產出同步雙吉他 TAB |
| 📺 **YouTube 連結** | 任意單曲影片網址 | 透過 `yt-dlp` 自動抓取音訊並進入自動扒譜流程 |
| 🎹 **MIDI 檔** | `.mid` `.midi` | 自動偵測拍速、配對主吉他／旋律音軌並推算和弦與副吉他編配 |
| 🎼 **Guitar Pro 譜檔** | `.gp3` `.gp4` `.gp5` `.gp` | 直接讀取原譜弦位與格數，無損轉成同步互動練習室 |

### 3. 雙引擎自動扒譜（快速 vs. AI 六軌分離）

| 比較項目 | ⚡ 快速模式 (`librosa`) | ✨ 精準模式 (`Demucs htdemucs_6s`) |
|---|---|---|
| **核心技術** | HPSS 和聲分離 + CQT 和弦 + pYIN 旋律追蹤 | 深度學習 6 軌分離（Guitar / Vocals / Bass / Drums / Piano / Other） |
| **硬體加速** | CPU 即可快速運行 | 自動偵測 **NVIDIA CUDA GPU** 加速（無獨顯則自動退回 CPU） |
| **消吉他伴奏** | — | ✅ 自動合成無吉他原曲伴奏 (`minus_guitar.mp3`) |
| **主吉他來源切換** | 自動主旋律 | ✅ 可隨時在 `AI 吉他軌` 與 `AI 人聲旋律` 之間切換重編 |

### 4. 毫秒級即時重編配 & 內建譜面編輯器
- **免重跑 AI 即時切換編配**：後端保存原始分析資料 (`analysis.json`)，切換 **難度**（`簡化練習版` / `標準完整版`）、**副吉他風格**（`自動隨段落` / `強力五和弦` / `刷弦和弦` / `清音分解`）或 **調弦**（`Standard` / `Drop D` / `降半音 Eb`）只需數毫秒即以 Viterbi 最短把位演算法重算指法。
- **Web Audio 即時電吉他音源（6 種音箱音色 + 一鍵試聽）**：內建 `清音 Clean`、`微破音 Crunch`、`日搖破音`、`重金屬 Metal`、`Solo 延遲（含立體聲 Delay）`、`木吉他` 6 種音色可即時切換與試聽；你在編輯模式修改格數時會**立刻試聽並反映在後續播放中**。
- **本地曲庫**：匯入過的歌曲自動儲存在 `data/songs/`，首次啟動亦會自動建立一首 138 BPM 的示範曲 `Neon Lariat` 供立即體驗。

---

## 🏗️ 系統架構流程

```mermaid
flowchart LR
    A["音樂來源<br/>MP3/WAV · YouTube · MIDI · GP"] --> B["分析與扒譜層<br/>Demucs 6-Stem (CUDA) / librosa / Parser"]
    B --> C["中繼音樂資料<br/>analysis.json + original / minus_guitar.mp3"]
    C --> D["吉他把位與編配引擎<br/>Viterbi 指法最佳化 · 五和弦 / 刷弦 / 分解"]
    D --> E["互動譜面資料<br/>score.json"]
    E --> F["前端練習室 (React + Canvas)<br/>60fps TAB 畫布 + Web Audio 電吉他合成器"]
```

---

## 🚀 快速開始（Windows）

### 環境需求
- **Python 3.10+**（建議 3.10 ~ 3.12）
- **Node.js 18+**
- **FFmpeg**（需加入系統 `PATH`；Windows 可直接執行 `winget install Gyan.FFmpeg`）
- *(選配)* **NVIDIA GPU**（自動啟用 CUDA 12.4 加速 Demucs 六軌分離）

### 兩步驟一鍵安裝與啟動（推薦）

```bash
git clone https://github.com/huoshihi/dual-guitar-tab-studio.git
cd dual-guitar-tab-studio
```

1. **雙擊 `setup.bat`**
   - 自動檢查 Python / Node.js / FFmpeg、建立 `backend\.venv`、偵測是否具備 NVIDIA GPU 以安裝對應版 PyTorch、安裝所有前後端依賴並編譯前端。
2. **雙擊 `start.bat`**
   - 啟動本地伺服器（`http://127.0.0.1:8765`）並自動開啟瀏覽器，關閉視窗即停止服務。

<details>
<summary><b>手動安裝與開發模式指令（展開查看）</b></summary>

#### 手動安裝
```bash
# 1. 建立後端虛擬環境與安裝 PyTorch (NVIDIA GPU 使用 cu124；無獨顯請移除 --index-url 參數)
cd backend
python -m venv .venv
.\.venv\Scripts\pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu124
.\.venv\Scripts\pip install -r requirements.txt

# 2. 安裝並編譯前端
cd ..\frontend
npm install
npm run build
```

#### 開發模式（前後端分離＋熱更新）
```bash
# 終端機 1：啟動 FastAPI 後端 (Port 8765)
cd backend
.\.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8765 --reload

# 終端機 2：啟動 Vite 前端開發伺服器 (Port 5173，已內建 /api Proxy)
cd frontend
npm run dev
```

</details>

---

## ⌨️ 操作與快捷鍵

| 情境 | 按鍵 / 操作 | 功能 |
|---|---|---|
| **播放模式** | `Space` | 播放 / 暫停 |
| **播放模式** | 點擊 TAB 畫布任意處 | 直接跳拍至該位置 |
| **編輯模式** | 點擊音符數字 | 選取該音符（可調弦、格數、悶音 `P.M.`） |
| **編輯模式** | 點擊弦線空白處 | 在該弦與拍點直接新增音符 |
| **編輯模式** | `↑` / `↓` | 選取音符格數 `+1` / `-1` |
| **編輯模式** | `Shift + ↑` / `Shift + ↓` | 自動移高 / 移低八度並配對合理弦位 |
| **編輯模式** | `Delete` / `Backspace` | 刪除選取音符 |
| **編輯模式** | `Ctrl + Z` | 復原上一步譜面修改 |

---

## 📂 專案結構

```text
dual-guitar-tab-studio/
├── setup.bat                   # Windows 一鍵環境安裝腳本（自動偵測 GPU/CPU）
├── start.bat                   # Windows 一鍵啟動並開啟瀏覽器
├── backend/
│   ├── requirements.txt        # Python 套件清單
│   └── app/
│       ├── main.py             # FastAPI 伺服器、REST API、音訊串流與靜態檔託管
│       ├── transcriber.py      # 快速模式 (librosa) 與精準模式 (Demucs 6-stem CUDA)
│       ├── arranger.py         # Viterbi 吉他指法最佳化與雙吉他編配器
│       ├── importers.py        # YouTube (yt-dlp)、MIDI (mido)、Guitar Pro 解析器
│       ├── demo_generator.py   # 內建 138 BPM 示範曲與雙軌音訊生成器
│       ├── models.py           # Pydantic 資料結構與調弦表
│       └── storage.py          # 本地曲庫讀寫與背景任務狀態管理
├── frontend/
│   └── src/
│       ├── App.tsx             # 主練習室狀態、音訊同步與混音控制
│       ├── audio/guitarSynth.ts# Web Audio 即時電吉他物理/諧波合成引擎
│       └── components/
│           ├── TabCanvas.tsx   # 高解析度 6 弦雙 TAB 互動畫布
│           ├── NoteEditorBar.tsx # 內嵌音符編輯工具列
│           ├── ImportModal.tsx # 音檔拖曳 / YouTube 匯入與即時進度條
│           └── LibraryDrawer.tsx # 本地曲庫管理面板
├── data/songs/                 # 本地分析結果與曲庫（已透過 .gitignore 排除）
└── docs/preview.png            # 介面預覽截圖
```

---

## ❓ 常見問題 (FAQ)

- **第一次執行「精準模式（Demucs）」為什麼比較久？**
  第一次使用時會自動下載 `htdemucs_6s` 預訓練模型權重並快取在本機，下載完之後每次分析同一台電腦就不再重複下載（使用 RTX 3060 等級顯卡約數十秒內完成）。
- **為什麼上傳 MP3 自動扒譜的快速 Solo 跟原譜不完全一樣？**
  AI 音高辨識從完整混音中擷取極快速樂句難免有誤差；建議搭配 **精準模式（AI 分軌）**，並在右上角開啟 **`編輯譜面`** 快速微調幾個關鍵格數，或直接匯入現成的 `.gp` / `.mid` 檔搭配本練習室使用！
- **YouTube 匯入失敗怎麼辦？**
  請確認系統已安裝 `ffmpeg`，若遇到 YouTube 近期改版導致抓取失敗，執行 `backend\.venv\Scripts\pip install -U yt-dlp` 更新 `yt-dlp` 即可。
