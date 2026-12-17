# 雙吉他練習室 ｜ Dual Guitar TAB Studio

丟入任意音樂、YouTube 連結、MIDI 或 Guitar Pro 譜檔，自動生成與原曲同步的互動式**雙電吉他六線譜（TAB）練習室**。

## 主要功能

- **四種匯入方式**：
  - 本地音檔：MP3 / WAV / M4A / FLAC / OGG / AAC
  - YouTube 連結：自動透過 `yt-dlp` 擷取音訊並分析
  - MIDI（`.mid` / `.midi`）：自動配對主副吉他音軌與和弦
  - Guitar Pro（`.gp3` / `.gp4` / `.gp5` / `.gp`）：保留原譜弦位與格數
- **雙引擎自動扒譜**：
  - **精準模式（Demucs `htdemucs_6s` AI 六軌分離）**：支援 NVIDIA CUDA GPU 加速，自動分離吉他／人聲／鼓／貝斯，提升扒譜準度並自動產出**「消吉他伴奏」**音軌。
  - **快速模式**：輕量 `librosa` 和聲分離＋CQT 和弦辨識＋pYIN 旋律追蹤，快速出譜。
- **互動式雙吉他練習室**：
  - 6 弦雙譜畫布（青綠主吉他 LEAD + 橘黃副吉他 RHYTHM），2 當前小節＋右側 1 預覽小節，點譜面即跳拍。
  - `0.5×`～`1×` 變速不變調、段落跳轉、上/下兩小節、`循環本段`、`循環兩小節`。
  - 7 種混音組合（原曲＋主/副/雙吉他、只聽原曲/主/副/雙吉他）＋ 音量比重 ＋ 消吉他伴奏切換。
  - 即時重新編配（無須重跑 AI）：簡化練習版／標準完整版、副吉他風格（自動／五和弦／刷弦／分解）、調弦（Standard / Drop D / 降半音）、示範音色（日搖破音／清音）。
  - 內建簡易譜面編輯器：點選音符即可改格數、換弦、移八度、悶音 P.M.、刪除與復原，Web Audio 即時合成並播放修改後音高。
- **本地曲庫**：所有分析過的歌曲皆自動儲存在 `data/songs/`，隨時開啟續練；首次啟動亦會自動建立內建示範曲。

## 環境需求與安裝（首次 Clone）

需要 **Python 3.10+**、**Node.js 18+** 與 **FFmpeg**（有 NVIDIA GPU 會自動啟用 CUDA 加速 Demucs，無獨顯也會自動安裝 CPU 版）。

### 方法 A：Windows 一鍵安裝（推薦）

1. 雙擊 **`setup.bat`** — 自動檢查環境、建立 `backend\.venv`、偵測 NVIDIA GPU 安裝對應版 PyTorch 與所有前後端套件並建置介面。
2. 安裝完成後，雙擊 **`start.bat`** 即可啟動並自動開啟瀏覽器（`http://127.0.0.1:8765`）。

### 方法 B：手動指令安裝

```bash
# 1. 建立後端虛擬環境並安裝套件
cd backend
python -m venv .venv
# Windows PowerShell (NVIDIA GPU):
.\.venv\Scripts\pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu124
.\.venv\Scripts\pip install -r requirements.txt

# 2. 安裝並建置前端
cd ..\frontend
npm install
npm run build
```

## 一鍵啟動（Windows）

直接雙擊專案根目錄的 **`start.bat`**，會自動啟動伺服器並開啟瀏覽器（`http://127.0.0.1:8765`）。

> 開發模式（前端熱更新）：
> 1. 後端：`backend\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8765 --reload`
> 2. 前端：`cd frontend && npm run dev`（開啟 `http://localhost:5173`）
