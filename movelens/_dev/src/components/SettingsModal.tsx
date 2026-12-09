import React, { useState } from 'react';
import { Cpu, Sliders, Volume2, X } from 'lucide-react';
import type { AppSettings, BoardThemeId, Locale } from '../types/chess';
import { t } from '../i18n';
import { SOUND_SETS, playChessSound, preloadSoundSet, type SoundSetId } from '../lib/sound';

interface SettingsModalProps {
  open: boolean;
  initialTab?: 'engine' | 'board';
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onClose: () => void;
}

const DEPTH_OPTIONS = [
  { value: 10, key: 'depthFast' as const },
  { value: 14, key: 'depthBalanced' as const },
  { value: 16, key: 'depthHigh' as const },
  { value: 18, key: 'depthDeep' as const },
];

const TIME_OPTIONS = [3, 5, 10, 20, 30, 0] as const; // 0 = unlimited
const LINE_OPTIONS = [1, 2, 3, 4, 5] as const;

const THEME_OPTIONS: Array<{
  value: BoardThemeId;
  key: 'themeForest' | 'themeWalnut' | 'themeSlate' | 'themeSage';
  swatch: [string, string];
}> = [
  { value: 'forest', key: 'themeForest', swatch: ['#ECECD4', '#678C61'] },
  { value: 'walnut', key: 'themeWalnut', swatch: ['#E7D8C3', '#9C7351'] },
  { value: 'slate', key: 'themeSlate', swatch: ['#D9E0E8', '#63768D'] },
  { value: 'sage', key: 'themeSage', swatch: ['#E3E8DC', '#6C8468'] },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'engine',
  settings,
  onChange,
  onClose,
}) => {
  const [tab, setTab] = useState<'engine' | 'board'>(initialTab);

  React.useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  if (!open) return null;
  const { locale } = settings;

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{t(locale, 'settings')}</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={t(locale, 'close')}
          >
            <X size={18} />
          </button>
        </div>

        <div className="segmented-tabs modal-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'engine'}
            className={`segmented-tab ${tab === 'engine' ? 'is-active' : ''}`}
            onClick={() => setTab('engine')}
          >
            <Cpu size={14} />
            <span>{t(locale, 'settingsTabEngine')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'board'}
            className={`segmented-tab ${tab === 'board' ? 'is-active' : ''}`}
            onClick={() => setTab('board')}
          >
            <Sliders size={14} />
            <span>{t(locale, 'settingsTabBoard')}</span>
          </button>
        </div>

        <div className="modal-body">
          {tab === 'engine' ? (
            <>
              <div className="setting-group">
                <label className="setting-label">{t(locale, 'settingEngineName')}</label>
                <div className="engine-identity-box">
                  <Cpu size={15} />
                  <span>{t(locale, 'engineNameBadge')}</span>
                </div>
              </div>

              <div className="setting-group">
                <label className="setting-label">{t(locale, 'settingDepth')}</label>
                <div className="option-grid-2">
                  {DEPTH_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`option-row ${settings.analysisDepth === opt.value ? 'is-selected' : ''}`}
                      onClick={() => onChange({ ...settings, analysisDepth: opt.value })}
                    >
                      <span>{t(locale, opt.key)}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-group">
                <label className="setting-label">{t(locale, 'settingMaxTime')}</label>
                <div className="option-grid-3">
                  {TIME_OPTIONS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      className={`option-chip ${settings.liveMaxTimeSec === sec ? 'is-selected' : ''}`}
                      onClick={() => onChange({ ...settings, liveMaxTimeSec: sec })}
                    >
                      {sec === 0 ? t(locale, 'timeUnlimited') : t(locale, 'timeSec', { sec })}
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-group">
                <label className="setting-label">{t(locale, 'settingLines')}</label>
                <div className="option-grid-5">
                  {LINE_OPTIONS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`option-chip tabular ${settings.multiPv === n ? 'is-selected' : ''}`}
                      onClick={() => onChange({ ...settings, multiPv: n })}
                    >
                      {t(locale, 'linesCount', { n })}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="setting-group">
                <label className="setting-label">{t(locale, 'settingTheme')}</label>
                <div className="theme-grid">
                  {THEME_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`theme-btn ${settings.boardTheme === opt.value ? 'is-selected' : ''}`}
                      onClick={() => onChange({ ...settings, boardTheme: opt.value })}
                    >
                      <span className="theme-swatch">
                        <span style={{ background: opt.swatch[0] }} />
                        <span style={{ background: opt.swatch[1] }} />
                      </span>
                      <span>{t(locale, opt.key)}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-group">
                <label className="toggle-row">
                  <span>{t(locale, 'settingArrows')}</span>
                  <input
                    type="checkbox"
                    checked={settings.showBestArrow}
                    onChange={(e) => onChange({ ...settings, showBestArrow: e.target.checked })}
                  />
                </label>
                <label className="toggle-row">
                  <span>{t(locale, 'settingSound')}</span>
                  <input
                    type="checkbox"
                    checked={settings.soundEnabled}
                    onChange={(e) => onChange({ ...settings, soundEnabled: e.target.checked })}
                  />
                </label>
                <label className="toggle-row">
                  <span>{t(locale, 'settingAutoAnalyze')}</span>
                  <input
                    type="checkbox"
                    checked={settings.autoAnalyze}
                    onChange={(e) => onChange({ ...settings, autoAnalyze: e.target.checked })}
                  />
                </label>
              </div>

              <div className="setting-group">
                <label className="setting-label">{t(locale, 'settingSoundSet')}</label>
                <div className="sound-set-grid" role="radiogroup" aria-label={t(locale, 'settingSoundSet')}>
                  {SOUND_SETS.map((id: SoundSetId) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={settings.soundSet === id}
                      className={`theme-btn ${settings.soundSet === id ? 'is-selected' : ''}`}
                      onClick={() => {
                        preloadSoundSet(id);
                        playChessSound('move', true, id);
                        onChange({ ...settings, soundSet: id, soundEnabled: true });
                      }}
                    >
                      <Volume2 size={14} aria-hidden />
                      <span>{t(locale, `soundSet_${id}`)}</span>
                    </button>
                  ))}
                </div>
                <p className="setting-hint">{t(locale, 'soundTryHint')}</p>
              </div>

              <div className="setting-group">
                <label className="setting-label">{t(locale, 'settingLanguage')}</label>
                <div className="segmented-tabs">
                  {(['ko', 'en'] as Locale[]).map((loc) => (
                    <button
                      key={loc}
                      type="button"
                      className={`segmented-tab ${settings.locale === loc ? 'is-active' : ''}`}
                      onClick={() => onChange({ ...settings, locale: loc })}
                    >
                      {loc === 'ko' ? '한국어' : 'English'}
                    </button>
                  ))}
                </div>
              </div>

              <p className="install-hint">{t(locale, 'installHint')}</p>
            </>
          )}
          <p className="made-by">
            {t(locale, 'madeBy')}{' '}
            <a href="https://lumenlab.page" target="_blank" rel="noopener">
              Lumen Lab
            </a>
          </p>
        </div>
      </div>
    </div>
  );
};
