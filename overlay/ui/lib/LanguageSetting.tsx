import { useState } from 'react';
import { getLanguage, setLanguage, type Language } from './i18n';

/**
 * Language switch for the settings page.
 *
 * Rendered by React (patched into the upstream SettingsPage JSX) instead of
 * being injected into the DOM: the previous DOM-injection approach made React
 * and the MutationObserver fight over the same container, which froze the
 * iOS WebView right after the key import.
 */
export function LanguageSetting() {
    const [lang, setLang] = useState<Language>(getLanguage());

    return (
        <div className="settings-section" data-i18n-skip>
            <h3 className="settings-section-title">语言 / Language</h3>
            <div className="settings-row">
                <div className="settings-row-label">
                    <h4>界面语言 / Interface language</h4>
                    <p>切换后立即生效并保存。Changes apply immediately.</p>
                </div>
                <div className="settings-row-control">
                    <select
                        className="input"
                        value={lang}
                        onChange={(event) => {
                            const next = event.target.value as Language;
                            setLang(next);
                            void setLanguage(next);
                        }}
                        style={{ minWidth: 160 }}
                    >
                        <option value="zh">中文（简体）</option>
                        <option value="en">English</option>
                    </select>
                </div>
            </div>
        </div>
    );
}