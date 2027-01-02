// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AppShell,
  Badge,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  COLOR_SCHEME_STORAGE_KEY,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DimensionBadge,
  ElementCard,
  GuardrailBadge,
  Input,
  NativeDialog,
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SupportLevelDot,
  SupportMatrixBadge,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ThemeToggle,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./index.js";

function installMatchMediaMock(initialDark: boolean) {
  let matches = initialDark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mql: MediaQueryList = {
    media: "(prefers-color-scheme: dark)",
    get matches() {
      return matches;
    },
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
      if (typeof cb === "function") {
        listeners.add(cb as (event: MediaQueryListEvent) => void);
      }
    },
    removeEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
      if (typeof cb === "function") {
        listeners.delete(cb as (event: MediaQueryListEvent) => void);
      }
    },
    dispatchEvent: () => true,
  };

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn(() => mql),
  });

  return {
    emitChange(nextDark: boolean) {
      matches = nextDark;
      const evt = { matches: nextDark, media: "(prefers-color-scheme: dark)" } as MediaQueryListEvent;
      for (const listener of listeners) {
        listener(evt);
      }
    },
  };
}

describe("@zsx/ui components", () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders ElementCard with FORBID opacity, aria-disabled, localized zh-CN defaults, and non-bypassable toggle", () => {
    const onToggle = vi.fn();
    const onInspect = vi.fn();
    render(
      <ElementCard
        id="D3.MOVE.STATIC.locked"
        dimension="D3"
        nameZh="固定机位"
        nameEn="Static Camera"
        tier="core"
        locked
        forbiddenReason="Time-freeze recipe forbids static camera"
        support={{ kling: "native", veo: "prompt" }}
        selectedModel="kling"
        onToggle={onToggle}
        onInspect={onInspect}
      />,
    );

    const titleEl = screen.getByText("固定机位");
    const card = titleEl.closest("article");
    expect(card?.getAttribute("data-element-id")).toBe("D3.MOVE.STATIC.locked");
    expect(titleEl.getAttribute("title")).toBe("D3.MOVE.STATIC.locked");
    expect(screen.queryByText("D3.MOVE.STATIC.locked")).toBeNull();
    expect(card?.className).toContain("opacity-45");
    expect(screen.getByRole("status", { name: "规格锁定" })).toBeTruthy();
    expect(screen.getByText("已锁定")).toBeTruthy();
    expect(screen.getByText("★ 核心")).toBeTruthy();
    expect(screen.getByText("配方禁用")).toBeTruthy();
    expect(screen.getByText("Time-freeze recipe forbids static camera")).toBeTruthy();
    expect(screen.queryByText("Static Camera")).toBeNull();

    const toggleBtn = screen.getByRole("button", { name: "+ 选用" });
    expect(toggleBtn.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(toggleBtn);
    expect(onToggle).not.toHaveBeenCalled();

    const inspectBtn = screen.getByRole("button", { name: /查看 D3.MOVE.STATIC.locked 详情/ });
    expect(inspectBtn.getAttribute("title")).toBe("详情");
    fireEvent.click(inspectBtn);
    expect(onInspect).toHaveBeenCalledWith("D3.MOVE.STATIC.locked");
  });

  it("renders ElementCard normally when allowed and triggers onToggle", () => {
    const onToggle = vi.fn();
    render(
      <ElementCard
        id="D1.ROLE.ANIMAL.cat_orange"
        dimension="D1"
        nameZh="橘猫"
        nameEn="Orange tabby cat"
        supportLevel="native"
        selectedModel="kling"
        onToggle={onToggle}
      />,
    );

    const toggleBtn = screen.getByRole("button", { name: "+ 选用" });
    expect(toggleBtn.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(toggleBtn);
    expect(onToggle).toHaveBeenCalledWith("D1.ROLE.ANIMAL.cat_orange");
    expect(screen.getByRole("status", { name: "kling: 原生" })).toBeTruthy();
  });

  it("enforces strict single-language rendering in ElementCard for zh-CN and en-US", () => {
    const { rerender } = render(
      <ElementCard
        id="D1.ROLE.ANIMAL.fox"
        dimension="D1"
        nameZh="赤狐"
        nameEn="Red Fox"
        tier="extended"
        locked
        selected
        locale="zh-CN"
        supportLevel="prompt-weak"
        selectedModel="hailuo"
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByText("赤狐")).toBeTruthy();
    expect(screen.queryByText("Red Fox")).toBeNull();
    expect(screen.getByText("扩展")).toBeTruthy();
    expect(screen.getByText("已锁定")).toBeTruthy();
    expect(screen.getByText("已选")).toBeTruthy();
    expect(screen.getByRole("status", { name: "hailuo: 弱支持" })).toBeTruthy();

    rerender(
      <ElementCard
        id="D1.ROLE.ANIMAL.fox"
        dimension="D1"
        nameZh="赤狐"
        nameEn="Red Fox"
        tier="extended"
        locked
        selected={false}
        locale="en-US"
        supportLevel="prompt-weak"
        selectedModel="hailuo"
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByText("Red Fox")).toBeTruthy();
    expect(screen.queryByText("赤狐")).toBeNull();
    expect(screen.getByText("EXT")).toBeTruthy();
    expect(screen.getByText("LOCK")).toBeTruthy();
    expect(screen.getByRole("status", { name: "FORCE_LOCK" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "+ Select" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Inspect D1.ROLE.ANIMAL.fox" }).getAttribute("title")).toBe(
      "Details",
    );
    expect(screen.getByRole("status", { name: "hailuo: prompt-weak" })).toBeTruthy();
  });

  it("supports showSemanticId and previewImage on ElementCard", () => {
    const { rerender } = render(
      <ElementCard
        id="D1.ROLE.ANIMAL.cat_orange"
        dimension="D1"
        nameZh="橘猫"
        nameEn="Orange tabby cat"
        previewImage="https://example.com/cat.jpg"
        showSemanticId
      />,
    );

    expect(screen.getByText("D1.ROLE.ANIMAL.cat_orange")).toBeTruthy();
    const img = screen.getByRole("img", { name: "橘猫" }) as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("https://example.com/cat.jpg");
    expect(img.parentElement?.className).toContain("aspect-video");

    rerender(
      <ElementCard
        id="D1.ROLE.ANIMAL.cat_orange"
        dimension="D1"
        nameZh="橘猫"
        nameEn="Orange tabby cat"
      />,
    );
    expect(screen.queryByText("D1.ROLE.ANIMAL.cat_orange")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("renders ElementCard selectionMode='single', willReplace, and non-blocking modalityNotice", () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <ElementCard
        id="D3.SHOT.STD.medium"
        dimension="D3"
        nameZh="中景"
        nameEn="Medium shot"
        selectionMode="single"
        onToggle={onToggle}
      />,
    );

    const singleBtn = screen.getByRole("button", { name: "选择" });
    expect(singleBtn.getAttribute("data-selection-mode")).toBe("single");
    expect(singleBtn.getAttribute("data-will-replace")).toBe("false");
    expect(singleBtn.getAttribute("aria-pressed")).toBe("false");
    expect(singleBtn.getAttribute("aria-disabled")).toBeNull();

    rerender(
      <ElementCard
        id="D3.SHOT.BODY.cowboy"
        dimension="D3"
        nameZh="七分身景"
        nameEn="Cowboy shot"
        selectionMode="single"
        willReplace
        modalityNotice="仅视频模型支持运镜，图片模型将忽略"
        onToggle={onToggle}
      />,
    );

    const replaceBtn = screen.getByRole("button", { name: "替换" });
    expect(replaceBtn.getAttribute("data-selection-mode")).toBe("single");
    expect(replaceBtn.getAttribute("data-will-replace")).toBe("true");
    expect(replaceBtn.getAttribute("aria-disabled")).toBeNull();

    const notice = screen.getByRole("note");
    expect(notice.getAttribute("data-modality-notice")).toBe("true");
    expect(notice.textContent).toContain("仅视频模型支持运镜，图片模型将忽略");

    fireEvent.click(replaceBtn);
    expect(onToggle).toHaveBeenCalledWith("D3.SHOT.BODY.cowboy");

    rerender(
      <ElementCard
        id="D3.SHOT.BODY.cowboy"
        dimension="D3"
        nameZh="七分身景"
        nameEn="Cowboy shot"
        selectionMode="single"
        willReplace
        locale="en-US"
        onToggle={onToggle}
      />,
    );
    expect(screen.getByRole("button", { name: "Replace" })).toBeTruthy();

    rerender(
      <ElementCard
        id="D3.SHOT.STD.medium"
        dimension="D3"
        nameZh="中景"
        nameEn="Medium shot"
        selectionMode="single"
        locale="en-US"
        onToggle={onToggle}
      />,
    );
    expect(screen.getByRole("button", { name: "Select" })).toBeTruthy();
  });

  it("renders GuardrailBadge modes with icons, recipe attribution, and bilingual labels", () => {
    const { rerender } = render(
      <div>
        <GuardrailBadge mode="force_lock" reason="Locked to 9:16" recipeName="RCP.001" />
        <GuardrailBadge mode="forbid" reason="Motion disabled" />
        <GuardrailBadge mode="blocked" reason="Lip-sync conflict" />
        <GuardrailBadge mode="warning" reason="Duration clamped to 6s" />
        <DimensionBadge dimension="D4" label="D4 Spec" />
      </div>,
    );

    expect(screen.getByText("规格锁定")).toBeTruthy();
    expect(screen.getByText("配方禁用")).toBeTruthy();
    expect(screen.getByText("冲突阻断")).toBeTruthy();
    expect(screen.getByText("告警")).toBeTruthy();
    expect(screen.getByText("[RCP.001]")).toBeTruthy();
    expect(screen.getByText("D4 Spec")).toBeTruthy();

    rerender(
      <div>
        <GuardrailBadge
          mode="force_lock"
          reason="Locked to 9:16"
          recipeName="RCP.001"
          locale="en-US"
        />
        <GuardrailBadge mode="forbid" reason="Motion disabled" locale="en-US" />
        <GuardrailBadge mode="blocked" reason="Lip-sync conflict" locale="en-US" />
        <GuardrailBadge mode="warning" reason="Duration clamped to 6s" locale="en-US" />
      </div>,
    );

    expect(screen.getByText("FORCE_LOCK")).toBeTruthy();
    expect(screen.getByText("FORBID")).toBeTruthy();
    expect(screen.getByText("BLOCKED")).toBeTruthy();
    expect(screen.getByText("WARNING")).toBeTruthy();
  });

  it("renders SupportLevelDot and SupportMatrixBadge with localized zh-CN and en-US labels", () => {
    const support = {
      kling: "native",
      veo: "prompt",
      hailuo: "prompt-weak",
      pika: "unsupported",
    } as const;

    const { rerender } = render(
      <div>
        <SupportLevelDot level="native" showLabel />
        <SupportMatrixBadge support={support} selectedModel="kling" />
      </div>,
    );
    expect(screen.getByRole("status", { name: "支持等级: 原生" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "kling: 原生" })).toBeTruthy();

    rerender(<SupportMatrixBadge support={support} selectedModel="veo" showAll />);
    expect(screen.getByRole("status", { name: "veo: 提示词" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "hailuo: 弱支持" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "pika: 不支持" })).toBeTruthy();

    rerender(<SupportMatrixBadge support={support} selectedModel="veo" showAll locale="en-US" />);
    expect(screen.getByRole("status", { name: "veo: prompt" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "hailuo: prompt-weak" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "pika: unsupported" })).toBeTruthy();

    rerender(<SupportMatrixBadge support={{}} />);
    expect(screen.getByText("暂无模型支持矩阵")).toBeTruthy();

    rerender(<SupportMatrixBadge support={{}} locale="en-US" />);
    expect(screen.getByText("No model support matrix")).toBeTruthy();
  });

  it("renders interactive SupportMatrixBadge buttons with modelLabels and onSelectModel", () => {
    const onSelectModel = vi.fn();
    render(
      <SupportMatrixBadge
        support={{ kling: "native", veo: "prompt" }}
        selectedModel="kling"
        showAll
        modelLabels={{ kling: "可灵 4.0", veo: "Veo 3.1" }}
        onSelectModel={onSelectModel}
      />,
    );

    const klingBtn = screen.getByRole("button", { name: /可灵 4.0/ });
    const veoBtn = screen.getByRole("button", { name: /Veo 3.1/ });
    expect(klingBtn.getAttribute("aria-pressed")).toBe("true");
    expect(klingBtn.getAttribute("data-matrix-model-id")).toBe("kling");
    expect(veoBtn.getAttribute("aria-pressed")).toBe("false");
    expect(veoBtn.getAttribute("data-matrix-model-id")).toBe("veo");

    fireEvent.click(veoBtn);
    expect(onSelectModel).toHaveBeenCalledWith("veo");
  });

  it("keeps unrated catalog models selectable without inventing a prompt rating", () => {
    const onSelectModel = vi.fn();
    const props = {
      showAll: true,
      selectedModel: "gpt_image",
      modelLabels: { kling: "Kling", gpt_image: "GPT Image" },
      onSelectModel,
    };
    const { rerender } = render(
      <SupportMatrixBadge {...props} support={{ kling: "prompt", legacy: "prompt-weak" }} />,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((el) => el.getAttribute("data-matrix-model-id"))).toEqual([
      "kling",
      "gpt_image",
      "legacy",
    ]);
    expect(screen.getByRole("status", { name: "Kling: 提示词" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "legacy: 弱支持" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "GPT Image: 未标注" })).toBeTruthy();
    const current = screen.getByRole("button", { name: /GPT Image/ });
    expect(current.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(current);
    expect(onSelectModel).toHaveBeenCalledWith("gpt_image");

    rerender(<SupportMatrixBadge {...props} locale="en-US" support={{}} />);
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(screen.getByRole("status", { name: "GPT Image: unannotated" })).toBeTruthy();
    expect(screen.queryByRole("status", { name: /: prompt/ })).toBeNull();
  });

  it("renders NativeDialog without role=dialog or aria-modal and resets returnValue on close", () => {
    const showModalSpy = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    const closeSpy = vi.fn(function (this: HTMLDialogElement, rv?: string) {
      if (rv !== undefined) {
        this.returnValue = rv;
      }
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });

    HTMLDialogElement.prototype.showModal = showModalSpy;
    HTMLDialogElement.prototype.close = closeSpy;

    const onClose = vi.fn();
    render(
      <NativeDialog open onClose={onClose} title="Asset Details">
        <p>Body content</p>
      </NativeDialog>,
    );

    const dialog = document.querySelector("dialog") as HTMLDialogElement;
    expect(dialog).toBeTruthy();
    expect(dialog.getAttribute("role")).toBeNull();
    expect(dialog.getAttribute("aria-modal")).toBeNull();
    expect(dialog.getAttribute("closedby")).toBe("any");
    expect(showModalSpy).toHaveBeenCalledTimes(1);

    const heading = screen.getByRole("heading", { level: 1, name: "Asset Details" });
    expect(dialog.getAttribute("aria-labelledby")).toBe(heading.id);

    dialog.returnValue = "confirm";
    dialog.dispatchEvent(new Event("close"));
    expect(onClose).toHaveBeenCalledWith("confirm");
    expect(dialog.returnValue).toBe("");
  });

  it("renders NativeDialog headerActions and footer when provided", () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    });

    render(
      <NativeDialog
        open
        onClose={vi.fn()}
        title="Inspect Shot"
        headerActions={<button type="button">Copy ID</button>}
        footer={<button type="button">Confirm</button>}
      >
        <p>Body</p>
      </NativeDialog>,
    );

    expect(screen.getByRole("button", { name: "Copy ID" })).toBeTruthy();
    const footerBtn = screen.getByRole("button", { name: "Confirm" });
    expect(footerBtn.closest("footer")).toBeTruthy();
  });

  it("ThemeToggle follows two-state override contract, syncs storage events, and preserves overrides on OS change", () => {
    const mm = installMatchMediaMock(true); // System prefers dark
    render(<ThemeToggle locale="en-US" showLabel />);

    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    const btn = screen.getByRole("button");
    expect(meta?.content).toBe("light dark");
    expect(btn.getAttribute("data-scheme")).toBe("dark");

    // 1. Toggle from dark (system) -> light (override)
    fireEvent.click(btn);
    expect(window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBe("light");
    expect(meta?.content).toBe("light");
    expect(btn.getAttribute("data-scheme")).toBe("light");

    // 2. OS switches to light -> stored override MUST NOT be deleted
    mm.emitChange(false);
    expect(window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBe("light");

    // 3. OS switches back to dark -> toggle back to dark (matches system) removes override
    mm.emitChange(true);
    fireEvent.click(btn);
    expect(window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBeNull();
    expect(meta?.content).toBe("light dark");

    // 4. Cross-tab storage sync updates meta
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: COLOR_SCHEME_STORAGE_KEY,
        newValue: "light",
      }),
    );
    expect(meta?.content).toBe("light");
  });

  it("renders Button, Input, and Badge primitives with semantic variants and Slot asChild", () => {
    const onClick = vi.fn();
    render(
      <div>
        <Button variant="danger" size="sm" onClick={onClick}>
          Delete
        </Button>
        <Button variant="outline" size="xs" asChild>
          <a href="#docs">Docs</a>
        </Button>
        <Input aria-label="Search elements" placeholder="Search..." disabled />
        <Badge variant="success">Native</Badge>
      </div>,
    );

    const btn = screen.getByRole("button", { name: "Delete" });
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(btn.className).toContain("--zsx-blocked");

    const link = screen.getByRole("link", { name: "Docs" });
    expect(link.tagName).toBe("A");
    expect(link.className).toContain("h-6");
    expect(link.className).toContain("leading-none");

    const input = screen.getByLabelText("Search elements") as HTMLInputElement;
    expect(input.disabled).toBe(true);
    expect(input.className).toContain("--zsx-bg-panel");

    const badge = screen.getByText("Native");
    expect(badge.className).toContain("--zsx-support-native");
  });

  it("renders ElementCard dual-action anchor/attachment labels, attachTargetHint, and secondaryAction", () => {
    const onToggle = vi.fn();
    const onNewSubject = vi.fn();
    render(
      <div>
        <ElementCard
          id="D1.ROLE.HUMAN.AGE.adult_30s"
          dimension="D1"
          nameZh="壮年(30-40岁)"
          nameEn="Adult (30-40s)"
          tier="core"
          categoryLabel="人类 · 年龄段"
          assetRole="anchor"
          assetRoleBadge="anchor"
          selectionMode="single"
          willReplace
          primaryActionLabel="替换"
          secondaryAction={{
            label: "+ 新主体",
            testId: "new-subject-btn",
            onClick: onNewSubject,
          }}
          onToggle={onToggle}
        />
        <ElementCard
          id="D1.LOOK.ETHNIC_CN.hanfu"
          dimension="D1"
          nameZh="汉服"
          nameEn="Hanfu"
          categoryLabel="中华传统"
          assetRole="attachment"
          assetRoleBadge="attachment"
          attachTargetHint="→ 主体 #1（青年）"
          onToggle={onToggle}
        />
      </div>,
    );

    expect(screen.getByText("人类 · 年龄段")).toBeTruthy();
    expect(screen.getByText("主干")).toBeTruthy();
    expect(screen.getByText("附件")).toBeTruthy();

    const replaceBtn = screen.getByRole("button", { name: "替换" });
    fireEvent.click(replaceBtn);
    expect(onToggle).toHaveBeenCalledWith("D1.ROLE.HUMAN.AGE.adult_30s");

    const secBtn = screen.getByTestId("new-subject-btn");
    fireEvent.click(secBtn);
    expect(onNewSubject).toHaveBeenCalledTimes(1);

    expect(screen.getByText("→ 主体 #1（青年）")).toBeTruthy();
    const insertBtn = screen.getByRole("button", { name: "插入" });
    fireEvent.click(insertBtn);
    expect(onToggle).toHaveBeenCalledWith("D1.LOOK.ETHNIC_CN.hanfu");

    const disabledInsert = vi.fn();
    render(
      <ElementCard
        id="D1.ROLE.HUMAN.GENDER.man"
        dimension="D1"
        nameZh="男性"
        nameEn="Man"
        assetRole="anchor"
        assetRoleBadge="anchor"
        primaryActionLabel="选择"
        secondaryAction={{
          label: "插入",
          testId: "disabled-insert-btn",
          disabled: true,
          onClick: disabledInsert,
        }}
        onToggle={onToggle}
      />,
    );
    const disabledBtn = screen.getByTestId("disabled-insert-btn") as HTMLButtonElement;
    expect(disabledBtn.disabled).toBe(true);
    fireEvent.click(disabledBtn);
    expect(disabledInsert).not.toHaveBeenCalled();
  });

  it("renders Radix Tabs and Switch primitives cleanly", () => {
    const onValueChange = vi.fn();
    const onCheckedChange = vi.fn();

    render(
      <div>
        <Tabs defaultValue="prompt" onValueChange={onValueChange}>
          <TabsList>
            <TabsTrigger value="prompt">Prompt</TabsTrigger>
            <TabsTrigger value="params">Params</TabsTrigger>
          </TabsList>
          <TabsContent value="prompt">Prompt body</TabsContent>
          <TabsContent value="params">Params body</TabsContent>
        </Tabs>

        <Switch aria-label="Auto compile" checked={false} onCheckedChange={onCheckedChange} />
      </div>,
    );

    expect(screen.getByText("Prompt body")).toBeTruthy();
    const paramsTab = screen.getByRole("tab", { name: "Params" });
    fireEvent.mouseDown(paramsTab, { button: 0, ctrlKey: false });
    expect(onValueChange).toHaveBeenCalledWith("params");

    const switchEl = screen.getByRole("switch", { name: "Auto compile" });
    expect(switchEl.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(switchEl);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it("renders Radix Select and Tooltip primitives with portal content and forwarded trigger attributes", () => {
    const { rerender } = render(
      <Select defaultValue="kling" open>
        <SelectTrigger
          id="model-select"
          data-testid="model-select-trigger"
          data-value="kling"
          aria-label="Target model"
          disabled
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="kling">Kling 4.0</SelectItem>
            <SelectItem value="veo">Veo 3.1</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>,
    );

    const trigger = screen.getByTestId("model-select-trigger") as HTMLButtonElement;
    expect(trigger.id).toBe("model-select");
    expect(trigger.disabled).toBe(true);
    expect(trigger.getAttribute("data-value")).toBe("kling");
    expect(trigger.getAttribute("aria-label")).toBe("Target model");
    expect(screen.getByRole("option", { name: "Kling 4.0" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Veo 3.1" })).toBeTruthy();

    rerender(
      <TooltipProvider>
        <Tooltip open>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Info">
              ?
            </Button>
          </TooltipTrigger>
          <TooltipContent>Model constraint hint</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );

    expect(screen.getByRole("tooltip").textContent).toContain("Model constraint hint");
  });

  it("renders Collapsible and toggles content visibility on trigger click", () => {
    const onOpenChange = vi.fn();

    render(
      <Collapsible defaultOpen={false} onOpenChange={onOpenChange}>
        <CollapsibleTrigger data-testid="collapsible-trigger">Toggle Section</CollapsibleTrigger>
        <CollapsibleContent>Advanced camera settings</CollapsibleContent>
      </Collapsible>,
    );

    const trigger = screen.getByTestId("collapsible-trigger");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Advanced camera settings")).toBeNull();

    fireEvent.click(trigger);
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Advanced camera settings")).toBeTruthy();

    fireEvent.click(trigger);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Advanced camera settings")).toBeNull();
  });

  it("renders Popover with portal content and handles trigger toggle", () => {
    const onOpenChange = vi.fn();

    render(
      <Popover onOpenChange={onOpenChange}>
        <PopoverAnchor>
          <span>Anchor target</span>
        </PopoverAnchor>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm">
            Open Filters
          </Button>
        </PopoverTrigger>
        <PopoverContent data-testid="popover-content">Filter options</PopoverContent>
      </Popover>,
    );

    expect(screen.queryByTestId("popover-content")).toBeNull();

    const trigger = screen.getByRole("button", { name: "Open Filters" });
    fireEvent.click(trigger);

    expect(onOpenChange).toHaveBeenCalledWith(true);
    const content = screen.getByTestId("popover-content");
    expect(content.textContent).toBe("Filter options");
    expect(content.getAttribute("data-align")).toBe("start");
    expect(content.className).toContain("--zsx-bg-elevated");
    expect(content.className).toContain("--zsx-border-strong");
  });

  it("renders Breadcrumb navigation landmark, interactive links, separators, and current page", () => {
    const onNavigate = vi.fn();

    render(
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink onClick={onNavigate}>All Dimensions</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>Camera Movement</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>,
    );

    const nav = screen.getByRole("navigation", { name: "breadcrumb" });
    expect(nav).toBeTruthy();

    const link = screen.getByRole("button", { name: "All Dimensions" });
    expect(link.getAttribute("type")).toBe("button");
    fireEvent.click(link);
    expect(onNavigate).toHaveBeenCalledTimes(1);

    const currentPage = screen.getByText("Camera Movement");
    expect(currentPage.getAttribute("aria-current")).toBe("page");

    const separators = nav.querySelectorAll('li[role="presentation"]');
    expect(separators).toHaveLength(1);
    expect(separators[0]?.getAttribute("aria-hidden")).toBe("true");
  });

  it("blocks Button click and keyboard activation when aria-disabled is true", () => {
    const onClick = vi.fn();
    render(
      <Button aria-disabled="true" onClick={onClick}>
        Locked Action
      </Button>,
    );

    const btn = screen.getByRole("button", { name: "Locked Action" });
    fireEvent.click(btn);
    fireEvent.keyDown(btn, { key: "Enter" });
    fireEvent.keyDown(btn, { key: " " });
    expect(onClick).not.toHaveBeenCalled();
  });

  it("prevents toggling off FORCE_LOCK selected ElementCard, binds aria-describedby, and rejects unsafe previewImage schemes", () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <ElementCard
        id="D3.MOVE.ORBIT.orbit_360"
        dimension="D3"
        nameZh="360度环绕"
        nameEn="360 Orbit"
        locked
        selected
        previewImage="javascript:alert(1)"
        onToggle={onToggle}
      />,
    );

    expect(screen.queryByRole("img")).toBeNull();
    const lockedBtn = screen.getByRole("button", { name: "已选" });
    expect(lockedBtn.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(lockedBtn);
    expect(onToggle).not.toHaveBeenCalled();

    rerender(
      <ElementCard
        id="D3.MOVE.STATIC.locked"
        dimension="D3"
        nameZh="固定机位"
        nameEn="Static Camera"
        forbiddenReason="Forbidden by active recipe"
        onToggle={onToggle}
      />,
    );
    const forbidBtn = screen.getByRole("button", { name: "+ 选用" });
    const describedById = forbidBtn.getAttribute("aria-describedby");
    expect(describedById).toBeTruthy();
    expect(document.getElementById(describedById!)?.textContent).toContain(
      "Forbidden by active recipe",
    );
  });

  it("renders unrecorded status in SupportMatrixBadge when selectedModel is absent from support map", () => {
    const { rerender } = render(
      <SupportMatrixBadge support={{ kling: "native" }} selectedModel="midjourney" />,
    );
    expect(screen.getByRole("status", { name: "midjourney: 未收录" })).toBeTruthy();

    rerender(
      <SupportMatrixBadge
        support={{ kling: "native" }}
        selectedModel="midjourney"
        locale="en-US"
      />,
    );
    expect(screen.getByRole("status", { name: "midjourney: unrecorded" })).toBeTruthy();
  });

  it("closes AppShell mobile drawers on Escape and marks background regions inert below xl", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 768,
    });
    installMatchMediaMock(true);

    const onLeftClose = vi.fn();
    const onRightClose = vi.fn();
    const { container } = render(
      <AppShell
        locale="zh-CN"
        topBar={<div>Top</div>}
        activityRail={<div>Rail</div>}
        leftFilter={<div>Left Filter Content</div>}
        rightInspector={<div>Right Inspector Content</div>}
        leftDrawerOpen
        onLeftDrawerClose={onLeftClose}
        rightDrawerOpen={false}
        onRightDrawerClose={onRightClose}
      >
        <div>Main Stage</div>
      </AppShell>,
    );

    expect(screen.getByRole("navigation", { name: "工作区导航" })).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "筛选" })).toBeTruthy();
    expect(container.querySelector("main")?.hasAttribute("inert")).toBe(true);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onLeftClose).toHaveBeenCalledTimes(1);
  });

  it("uses one inspector instance and leaves Escape to a nested modal", () => {
    installMatchMediaMock(true);
    const close = vi.fn();
    const { container } = render(
      <AppShell
        rightInspector={<><label htmlFor="notes">Notes</label><textarea id="notes" /></>}
        rightDrawerOpen
        onRightDrawerClose={close}
      >
        <dialog open>Commands</dialog>
      </AppShell>,
    );
    expect(container.querySelectorAll("#notes")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Inspector" }).contains(screen.getByLabelText("Notes"))).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(close).not.toHaveBeenCalled();
  });

  it("distinguishes an inline results list from a popup on native dialog cancel", () => {
    render(
      <NativeDialog open title="Commands" onClose={vi.fn()}>
        <div role="listbox" aria-label="Results" />
      </NativeDialog>,
    );
    const dialog = screen.getByRole("dialog");
    expect(fireEvent(dialog, new Event("cancel", { cancelable: true }))).toBe(true);
    screen.getByRole("listbox").setAttribute("data-state", "open");
    expect(fireEvent(dialog, new Event("cancel", { cancelable: true }))).toBe(false);
  });

  it("mounts Radix SelectContent inside NativeDialog Top Layer instead of document.body", () => {
    const onValueChange = vi.fn();
    render(
      <NativeDialog open onClose={vi.fn()} title="Pack Dialog">
        <Select defaultValue="adult" onValueChange={onValueChange}>
          <SelectTrigger data-testid="modal-select-trigger" aria-label="Age Stage">
            <SelectValue />
          </SelectTrigger>
          <SelectContent data-testid="modal-select-content">
            <SelectItem value="adult">Adult</SelectItem>
            <SelectItem value="teen">Teen</SelectItem>
          </SelectContent>
        </Select>
      </NativeDialog>,
    );

    const dialog = document.querySelector("dialog");
    expect(dialog).toBeTruthy();

    const trigger = screen.getByTestId("modal-select-trigger");
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    const content = screen.getByTestId("modal-select-content");
    expect(dialog?.contains(content)).toBe(true);
    expect(screen.getByRole("option", { name: "Teen" })).toBeTruthy();
  });

  it("supports compact header inspect placement and optional dimension badge hiding on ElementCard", () => {
    const onInspect = vi.fn();
    render(
      <ElementCard
        id="D1.ROLE.HUMAN.JOB_FOOD.barista"
        dimension="D1"
        nameZh="咖啡师"
        nameEn="Barista"
        categoryLabel="人类 · 职业"
        showDimensionBadge={false}
        inspectPlacement="header"
        supportLevel="native"
        selectedModel="kling"
        primaryActionLabel="添加"
        onToggle={vi.fn()}
        onInspect={onInspect}
      />,
    );

    expect(screen.queryByText("D1")).toBeNull();
    expect(screen.getByText("人类 · 职业")).toBeTruthy();
    expect(screen.getByText("咖啡师")).toBeTruthy();
    expect(screen.getByRole("button", { name: "添加" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "kling: 原生" })).toBeTruthy();
    const inspectBtn = screen.getByRole("button", {
      name: /查看 D1\.ROLE\.HUMAN\.JOB_FOOD\.barista 详情/,
    });
    fireEvent.click(inspectBtn);
    expect(onInspect).toHaveBeenCalledWith("D1.ROLE.HUMAN.JOB_FOOD.barista");
  });
});
