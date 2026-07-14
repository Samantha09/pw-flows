/**
 * 仿真 Dify 聊天页实体（只放定位器，无动作）。动作见同目录 traffic.ops.ts。
 * e2e/ai-dify-page.html。
 */
import type { Locator, Page } from '@playwright/test';

export class AiDifyPageEntity {
    readonly quickPanel: Locator;
    readonly messageInput: Locator;
    readonly sendBtn: Locator;
    readonly chatMessages: Locator;
    readonly typingIndicator: Locator;

    constructor(private readonly page: Page) {
        this.quickPanel = page.locator('.quick-panel');
        this.messageInput = page.locator('#messageInput:visible, .chat-input:visible').first();
        this.sendBtn = page.locator('#sendBtn:visible, .chat-input-area .send-btn:visible').first();
        this.chatMessages = page.locator('#chatMessages:visible, .chat-messages:visible').first();
        this.typingIndicator = page.locator('#typingIndicator');
    }

    latestAiReply(): Locator {
        return this.chatMessages.locator('.message.ai .message-content').last();
    }

    userMessage(messageText: string): Locator {
        return this.chatMessages
            .locator('.message.user .message-content')
            .filter({ hasText: messageText })
            .last();
    }
}
