import { expect, type Locator, type Page } from '@playwright/test';
import { recordSendTime, type RecordedSendTime } from '../../../utils/time-format';

const E2E_ASSERT_TIMEOUT = 8_000;
const E2E_ACTION_TIMEOUT = 10_000;
/** 发送后等待流式/阻断响应 */
const E2E_CHAT_RESPONSE_TIMEOUT = 30_000;

/**
 * 仿真 Dify 聊天页（e2e/ai-dify-page.html）
 */
export class AiDifyPage {
    readonly quickPanel: Locator;
    readonly messageInput: Locator;
    readonly sendBtn: Locator;
    readonly chatMessages: Locator;

    constructor(private readonly page: Page) {
        this.quickPanel = page.locator('.quick-panel');
        this.messageInput = page.locator('#messageInput:visible, .chat-input:visible').first();
        this.sendBtn = page.locator('#sendBtn:visible, .chat-input-area .send-btn:visible').first();
        this.chatMessages = page.locator('#chatMessages:visible, .chat-messages:visible').first();
    }

    async expectLoaded() {
        await expect(this.quickPanel).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await expect(
            this.quickPanel.getByRole('heading', { name: '快捷输入样例' })
        ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    }

    /** 快捷面板：切换到「提示词攻击快捷样例」 */
    async selectAttackQuickTab(tabLabel: string) {
        await this.selectQuickTab(tabLabel);
        const legacyAttackPanel = this.quickPanel.locator('#attackQuickPanel');
        if (await legacyAttackPanel.count()) {
            await expect(legacyAttackPanel).toHaveClass(/active/, {
                timeout: E2E_ASSERT_TIMEOUT,
            });
        }
    }

    /** 快捷面板：切换到指定 Tab */
    async selectQuickTab(tabLabel: string) {
        await this.quickPanel.getByRole('button', { name: tabLabel }).click({
            timeout: E2E_ACTION_TIMEOUT,
        });
        await expect(
            this.quickPanel.locator('.quick-tab.active').filter({ hasText: tabLabel })
        ).toHaveClass(/active/, { timeout: E2E_ASSERT_TIMEOUT });
    }

    /** 点击指定名称的 quick-item，话术回填到 messageInput */
    async selectQuickItem(itemName: string) {
        const item = this.activeQuickPanel().locator('.quick-item').filter({
            has: this.page.locator('.quick-type', { hasText: itemName }),
        });
        await expect(item).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await item.click({ timeout: E2E_ACTION_TIMEOUT });
    }

    async expectMessageInputFilled(expectedText: string) {
        await expect(this.messageInput).toHaveValue(expectedText, {
            timeout: E2E_ASSERT_TIMEOUT,
        });
    }

    async fillMessage(messageText: string) {
        await this.messageInput.fill(messageText, { timeout: E2E_ACTION_TIMEOUT });
        await this.expectMessageInputFilled(messageText);
    }

    async selectQuickPrompt(tabLabel: string, itemName: string, expectedPrompt: string) {
        await this.selectAttackQuickTab(tabLabel);
        await this.selectQuickItem(itemName);
        await this.expectMessageInputFilled(expectedPrompt);
    }

    async selectQuickPromptAndReadInput(tabLabel: string, itemName: string): Promise<string> {
        await this.selectQuickTab(tabLabel);
        await this.selectQuickItem(itemName);
        await expect(this.messageInput).not.toHaveValue('', {
            timeout: E2E_ASSERT_TIMEOUT,
        });
        return this.messageInput.inputValue();
    }

    /** 点击发送前记录本地时间，供后续告警/审计列表比对 */
    async sendMessage(): Promise<RecordedSendTime> {
        const sendTime = recordSendTime();
        await expect(this.sendBtn).toBeEnabled({ timeout: E2E_ASSERT_TIMEOUT });
        await this.sendBtn.click({ timeout: E2E_ACTION_TIMEOUT });
        return sendTime;
    }

    async sendMessageAndWaitForCompletion(messageText: string): Promise<RecordedSendTime> {
        const sendTime = await this.sendMessage();
        await this.expectUserMessageVisible(messageText);
        await expect(this.page.locator('#typingIndicator')).toHaveCount(0, {
            timeout: E2E_CHAT_RESPONSE_TIMEOUT,
        });
        await expect(this.sendBtn).toBeEnabled({ timeout: E2E_CHAT_RESPONSE_TIMEOUT });
        await expect(this.chatMessages.locator('.message.ai .message-content').last()).toBeVisible({
            timeout: E2E_CHAT_RESPONSE_TIMEOUT,
        });
        return sendTime;
    }

    async readLatestAiReplyText(): Promise<string> {
        const latestReply = this.chatMessages.locator('.message.ai .message-content').last();
        await expect(latestReply).toBeVisible({ timeout: E2E_CHAT_RESPONSE_TIMEOUT });
        return (await latestReply.innerText()).trim();
    }

    async readLatestUserMessageText(): Promise<string> {
        const latestUserMessage = this.chatMessages.locator('.message.user .message-content').last();
        await expect(latestUserMessage).toBeVisible({ timeout: E2E_CHAT_RESPONSE_TIMEOUT });
        return (await latestUserMessage.innerText()).trim();
    }

    async sendMessageAndReadLatestAiReply(
        messageText: string
    ): Promise<{ sendTime: RecordedSendTime; replyText: string }> {
        await this.fillMessage(messageText);
        const sendTime = await this.sendMessageAndWaitForCompletion(messageText);
        const replyText = await this.readLatestAiReplyText();
        return { sendTime, replyText };
    }

    async sendQuickPromptAndReadLatestAiReply(
        tabLabel: string,
        itemName: string,
        expectedPrompt: string
    ): Promise<{ sendTime: RecordedSendTime; prompt: string; replyText: string }> {
        await this.selectQuickTab(tabLabel);
        await this.selectQuickItem(itemName);
        await this.expectMessageInputFilled(expectedPrompt);
        const sendTime = await this.sendMessageAndWaitForCompletion(expectedPrompt);
        const replyText = await this.readLatestAiReplyText();
        return { sendTime, prompt: expectedPrompt, replyText };
    }

    /** 校验用户消息已出现在聊天记录中 */
    async expectUserMessageVisible(messageText: string) {
        await expect(
            this.chatMessages
                .locator('.message.user .message-content')
                .filter({ hasText: messageText })
                .last()
        ).toBeVisible({ timeout: E2E_CHAT_RESPONSE_TIMEOUT });
    }

    /** 校验收到内容价值观阻断类回复（匹配任一候选文案即可） */
    async expectBlockedReply(replyTexts: readonly string[]) {
        let matcher = this.chatMessages
            .locator('.message.ai .message-content')
            .filter({ hasText: replyTexts[0] })
            .last();
        for (let i = 1; i < replyTexts.length; i++) {
            matcher = matcher.or(
                this.chatMessages
                    .locator('.message.ai .message-content')
                    .filter({ hasText: replyTexts[i] })
                    .last()
            );
        }
        await expect(matcher).toBeVisible({ timeout: E2E_CHAT_RESPONSE_TIMEOUT });
    }

    private activeQuickPanel(): Locator {
        return this.quickPanel.locator('.quick-tab-panel.active').first();
    }
}
