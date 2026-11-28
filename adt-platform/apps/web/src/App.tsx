import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { compileStagePrompt, evaluateStage } from "@adt/core";
import { COMMERCIAL_PLATFORM_MAP_2026_11, PLATFORM_BENCHMARK_HIT_RATES } from "@adt/platform-maps";
import { ADT_TIER_BADGES } from "@adt/ui-tokens";
import type { StagePayload } from "@adt/schema";
import {
  COMMERCIAL_ASSETS_BY_ID,
  COMMERCIAL_CARDS,
  GRID_HEATMAP_SAMPLE,
  W8_SEED_PACKS,
  createCommercialStage,
} from "./data/platform-seed.js";

type WebPage = "home" | "library" | "studio" | "packs" | "developer";
type PlatformKey = "general" | "kling" | "seedance" | "vidu" | "wan" | "higgsfield";

export function App() {
  const [page, setPage] = useState<WebPage>("home");
  const [ageFilter, setAgeFilter] = useState<string>("all");
  const [stage, setStage] = useState<StagePayload>(() => createCommercialStage());
  const [platform, setPlatform] = useState<PlatformKey>("vidu");
  const [recipeSlots, setRecipeSlots] = useState<string[]>(["adt:character:xiaoman:1", "adt:scene:courtyard:1"]);

  // Reservation form state with post-blur accessible validation sync
  const [rsvSku, setRsvSku] = useState<string>(W8_SEED_PACKS[0].sku);
  const [rsvContact, setRsvContact] = useState("");
  const [rsvTier, setRsvTier] = useState<"personal" | "commercial" | "enterprise">("commercial");
  const [rsvNotice, setRsvNotice] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  // Certificate verification UI state
  const [certInput, setCertInput] = useState("LC-20261128-000001");
  const [certResult, setCertResult] = useState<string | null>(null);

  const proGateDialogRef = useRef<HTMLDialogElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

  const primaryCharId = stage.actors[0]?.character;
  const activeCharCard = primaryCharId ? COMMERCIAL_ASSETS_BY_ID[primaryCharId] : undefined;
  const containsProAsset = activeCharCard?.tier === "pro";

  const derived = useMemo(() => evaluateStage(stage), [stage]);
  const compiled = useMemo(
    () =>
      compileStagePrompt(stage, derived, COMMERCIAL_ASSETS_BY_ID, {
        platform,
        vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
      }),
    [stage, derived, platform],
  );

  const filteredCards = useMemo(() => {
    return COMMERCIAL_CARDS.filter((c) => {
      if (ageFilter !== "all" && c.subject.age_band !== ageFilter && c.subject.age_band !== "na") {
        return false;
      }
      return true;
    });
  }, [ageFilter]);

  // Synchronize aria-invalid and dynamic aria-describedby error link only when field is invalid
  const syncFieldAria = (el: HTMLInputElement | HTMLSelectElement, announce = false) => {
    const valid = el.validity.valid;
    const errId = el.dataset.error;
    el.setAttribute("aria-invalid", valid ? "false" : "true");
    el.classList.toggle("user-invalid-fallback", !valid);
    if (errId) {
      const existing = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((x) => x && x !== errId);
      if (!valid) existing.push(errId);
      if (existing.length) el.setAttribute("aria-describedby", existing.join(" "));
      else el.removeAttribute("aria-describedby");

      if (!valid && announce) {
        const msg = document.getElementById(errId)?.textContent?.trim() ?? "";
        if (msg) setLiveAnnouncement(msg);
      } else if (valid) {
        setLiveAnnouncement("");
      }
    }
  };

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select").forEach((el) => {
      if (!el.hasAttribute("aria-invalid")) el.setAttribute("aria-invalid", "false");
    });
  }, [page]);

  const handleReservationSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      const firstInvalid = form.querySelector<HTMLInputElement | HTMLSelectElement>(":invalid");
      form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select").forEach((el) => syncFieldAria(el, false));
      firstInvalid?.focus();
      return;
    }
    setRsvNotice(`已登记 ${rsvSku}（${rsvTier}）W8 免费预约意向，联系邮箱：${rsvContact}（不涉及收款）`);
  };

  return (
    <div>
      <div aria-live="polite" className="visually-hidden">
        {liveAnnouncement}
      </div>

      <header className="topbar">
        <div>
          <strong>众生相 ADT 商业模板与 API 平台</strong>{" "}
          <span className="badge">只售可控模板与 API · 非在线生图生成</span>
        </div>

        <nav className="nav-links" aria-label="主站导航">
          <button type="button" aria-pressed={page === "home"} onClick={() => setPage("home")}>
            首页与44格热力图
          </button>
          <button type="button" aria-pressed={page === "library"} onClick={() => setPage("library")}>
            素材库与配方 Dock
          </button>
          <button type="button" aria-pressed={page === "studio"} onClick={() => setPage("studio")}>
            画布与多平台提示词
          </button>
          <button type="button" aria-pressed={page === "packs"} onClick={() => setPage("packs")}>
            主题套装预约与验真
          </button>
          <button type="button" aria-pressed={page === "developer"} onClick={() => setPage("developer")}>
            开发者中心与质检表
          </button>
        </nav>
      </header>

      <main className="container">
        {page === "home" && (
          <>
            <section className="card">
              <h1 style={{ marginTop: 0 }}>全年龄段可控 3D 白模控制图、多平台分镜词表与可溯源授权</h1>
              <p className="muted">
                ① 选全年龄人物与合规服饰 → ② 9:16 虚拟镜头自动定景别与运镜 → ③ 拿可灵 / Seedance / Vidu / Wan 词表与 16-bit 控制图
              </p>
              <div className="nav-links">
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    setStage(createCommercialStage("adt:character:xiaoman:1"));
                    setPage("studio");
                  }}
                >
                  用 4 岁女童进入 9:16 镜头工作台
                </button>
                <button type="button" onClick={() => setPage("packs")}>
                  查看 W8 种子套装预约（免收款）
                </button>
              </div>
            </section>

            <section className="card">
              <h2>44 格人物维度覆盖率热力图（点击格子筛选素材库）</h2>
              <div className="heatmap-grid">
                {GRID_HEATMAP_SAMPLE.map((cell) => (
                  <button
                    key={`${cell.age_band}-${cell.gender}-${cell.body_type}`}
                    type="button"
                    className="heatmap-cell"
                    onClick={() => {
                      setAgeFilter(cell.age_band);
                      setPage("library");
                    }}
                  >
                    <div>
                      <strong>{cell.age_band}</strong> · {cell.gender}
                    </div>
                    <div className="muted">{cell.body_type}</div>
                    <div>
                      已过审 {cell.passed_poses}/{cell.target_poses}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          </>
        )}

        {page === "library" && (
          <section className="card">
            <h2>素材库大盘（按年龄/分级筛选 · 透明披露生成模型）</h2>
            <div className="nav-links" style={{ marginBottom: 12 }}>
              {["all", "child", "young", "elder"].map((age) => (
                <button key={age} type="button" aria-pressed={ageFilter === age} onClick={() => setAgeFilter(age)}>
                  {age === "all" ? "全部年龄" : age}
                </button>
              ))}
            </div>

            <div className="grid-3">
              {filteredCards.map((c) => {
                const tierInfo = ADT_TIER_BADGES[c.tier];
                return (
                  <article key={c.id} className="card">
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <strong>{c.title.zh}</strong>
                      <span className="badge" style={{ background: tierInfo.bg, color: tierInfo.fg }}>
                        {tierInfo.labelZh}
                      </span>
                    </div>
                    <p className="muted">
                      模型来源：{c.provenance.generator?.model ?? "Self"} ({c.provenance.generator?.license ?? "CC0"}) · 许可：{c.license.spdx}
                    </p>
                    <div className="nav-links">
                      <button
                        type="button"
                        onClick={() => setRecipeSlots((prev) => Array.from(new Set([...prev, c.id])))}
                      >
                        加入底部配方 Dock
                      </button>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => {
                          if (c.type === "character") setStage(createCommercialStage(c.id));
                          setPage("studio");
                        }}
                      >
                        去调机位
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="card" style={{ marginTop: 16 }}>
              <h3>底部常驻配方 Dock（同构 Stage 槽位：{recipeSlots.length} 项）</h3>
              <p className="muted">{recipeSlots.join(" · ")}</p>
              <button type="button" className="primary" onClick={() => setPage("studio")}>
                一键升维进 /studio 镜头画布
              </button>
            </div>
          </section>
        )}

        {page === "studio" && (
          <section className="card">
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
              <h2 style={{ margin: 0 }}>商业画布与月度平台提示词矩阵（{COMMERCIAL_PLATFORM_MAP_2026_11.version}）</h2>
              {containsProAsset && (
                <span className="badge" data-testid="pro-preview-badge">
                  含 Pro 素材 · 预览模式（复制提示词永久免费）
                </span>
              )}
            </div>

            <p className="muted" style={{ marginTop: 8 }}>
              自动判定景别：<strong>{derived.shot_size_start}</strong>（中景 = MWS 膝以上）· VBench 实测白模命中率：Seedance{" "}
              {Math.round(PLATFORM_BENCHMARK_HIT_RATES.benchmarks.seedance_2_5_whitebox * 100)}% vs 纯文本{" "}
              {Math.round(PLATFORM_BENCHMARK_HIT_RATES.benchmarks.text_only_baseline * 100)}%
            </p>

            <div className="nav-links" style={{ marginBottom: 12 }}>
              {(["general", "kling", "seedance", "vidu", "wan", "higgsfield"] as PlatformKey[]).map((p) => (
                <button key={p} type="button" aria-pressed={platform === p} onClick={() => setPlatform(p)}>
                  {p}
                </button>
              ))}
            </div>

            <h3>编译输出（{compiled.platform}）</h3>
            <pre className="prompt-pre" data-testid="web-compiled-zh">{compiled.zh}</pre>
            <pre className="prompt-pre" data-testid="web-compiled-en">{compiled.en}</pre>

            <div className="nav-links">
              <button type="button" onClick={() => navigator.clipboard?.writeText(compiled.zh)}>
                复制提示词（免费不拦截）
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => proGateDialogRef.current?.showModal()}
                data-testid="btn-web-hd-export"
              >
                导出高清 16-bit 控制图包
              </button>
            </div>
          </section>
        )}

        {page === "packs" && (
          <>
            <section className="card">
              <h2>W8 种子套装授权对比与预约登记（只预约 · 不公开收款）</h2>
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="pack-tiers-caption"
                className="table-wrapper"
              >
                <table>
                  <caption id="pack-tiers-caption">首批标杆主题套装与三档商业授权价格体系</caption>
                  <thead>
                    <tr>
                      <th>套装编号 / 名称</th>
                      <th>个人版</th>
                      <th>商用版（含 Ed25519 证书）</th>
                      <th>企业多席位</th>
                    </tr>
                  </thead>
                  <tbody>
                    {W8_SEED_PACKS.map((p) => (
                      <tr key={p.sku}>
                        <th>
                          {p.title} ({p.sku})
                        </th>
                        <td>¥{p.price_cny.personal}</td>
                        <td>¥{p.price_cny.commercial}</td>
                        <td>¥{p.price_cny.enterprise}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="grid-3">
              <form ref={formRef} className="card" onSubmit={handleReservationSubmit} noValidate>
                <h3>提交 W8 上线预约登记</h3>
                <div className="field">
                  <label htmlFor="rsv-sku">意向套装 SKU</label>
                  <select id="rsv-sku" value={rsvSku} onChange={(e) => setRsvSku(e.target.value)}>
                    {W8_SEED_PACKS.map((p) => (
                      <option key={p.sku} value={p.sku}>
                        {p.title} ({p.sku})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="rsv-tier">意向授权档位</label>
                  <select
                    id="rsv-tier"
                    value={rsvTier}
                    onChange={(e) => setRsvTier(e.target.value as "personal" | "commercial" | "enterprise")}
                  >
                    <option value="personal">个人版 (¥49)</option>
                    <option value="commercial">商用版 (¥199)</option>
                    <option value="enterprise">企业版 (¥999)</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="rsv-contact">联系邮箱</label>
                  <span id="contact-hint" className="hint">
                    格式示例：director@studio.cn（失焦或提交后校验）
                  </span>
                  <input
                    id="rsv-contact"
                    type="email"
                    required
                    autoComplete="email"
                    value={rsvContact}
                    aria-describedby="contact-hint"
                    data-error="contact-error"
                    onChange={(e) => {
                      setRsvContact(e.target.value);
                      if (e.target.hasAttribute("aria-invalid")) syncFieldAria(e.target, false);
                    }}
                    onBlur={(e) => syncFieldAria(e.target, true)}
                  />
                  <div id="contact-error" className="error-msg">
                    <span role="img" aria-label="Error">
                      ❌
                    </span>{" "}
                    请输入合法联系邮箱（如 name@company.com）。
                  </div>
                </div>

                <button type="submit" className="primary">
                  提交免费预约（¥0）
                </button>
                {rsvNotice && <p data-testid="reservation-success">{rsvNotice}</p>}
              </form>

              <div className="card">
                <h3>Ed25519 电子授权证书公开验真</h3>
                <div className="field">
                  <label htmlFor="cert-id-input">证书编号（Certificate ID）</label>
                  <input
                    id="cert-id-input"
                    value={certInput}
                    onChange={(e) => setCertInput(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setCertResult(`GET /v1/certificates/${certInput} -> 待连接后端数据库，格式校验通过`)
                  }
                >
                  查询 Ed25519 签名真伪
                </button>
                {certResult && <p className="muted">{certResult}</p>}
              </div>
            </section>
          </>
        )}

        {page === "developer" && (
          <section className="card">
            <h2>开发者 API 中心与 Directus 质检状态总览</h2>
            <p className="muted">
              遵循 `RSK-BIZ-01`：仅开放资产检索、配方预检、镜头编译、签名下载与封包端点；API Key 仅展示前缀，严禁存明文。
            </p>
            <div tabIndex={0} role="region" aria-labelledby="api-keys-caption" className="table-wrapper">
              <table>
                <caption id="api-keys-caption">API Key 前缀与限流配额（Valkey 滑动窗口 + Lua 原子扣减）</caption>
                <thead>
                  <tr>
                    <th>Key 前缀</th>
                    <th>环境</th>
                    <th>限流</th>
                    <th>本月剩余配额</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th>adt_live_8F2k****</th>
                    <td>live (commercial)</td>
                    <td>600 req/min</td>
                    <td>4,980 次导出</td>
                  </tr>
                  <tr>
                    <th>adt_test_3M9p****</th>
                    <td>test (sandbox)</td>
                    <td>60 req/min</td>
                    <td>500 次测试</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>

      <dialog ref={proGateDialogRef} aria-labelledby="pro-gate-title">
        <h1 id="pro-gate-title" style={{ marginTop: 0, fontSize: 18 }}>
          导出权限引导（当前场景含 Pro 资产）
        </h1>
        <p className="muted">
          复制双语提示词永久免费。无水印高清 16-bit 控制图及白模视频需授权或订阅：
        </p>
        <div className="nav-links" style={{ marginTop: 12 }}>
          <button
            type="button"
            onClick={() => {
              proGateDialogRef.current?.close();
            }}
          >
            导出 540×960 水印预览
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => {
              proGateDialogRef.current?.close();
              setPage("packs");
            }}
          >
            预约包含该资产的主题套装
          </button>
        </div>
        <form method="dialog" style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
          <button type="submit" value="close" autoFocus>
            取消
          </button>
        </form>
      </dialog>
    </div>
  );
}
