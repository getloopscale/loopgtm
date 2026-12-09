import { describe, expect, it } from 'vitest'

import {
  readButtonUpdate,
  readMessageUpdate,
  readMigrationUpdate,
  telegramMessageSchema,
} from './updates'

const privateUpdate = (from: number, text: string) => ({
  update_id: 7,
  message: {
    message_id: 1,
    date: 0,
    from: { id: from, is_bot: false, first_name: 'Paulo' },
    chat: { id: from, type: 'private' },
    text,
  },
})

describe('reading a message from a webhook update', () => {
  it('reads the chat, the sender and the text of a private message', () => {
    expect(readMessageUpdate(privateUpdate(42, 'How is the site doing?'))).toEqual({
      updateId: 7,
      chatId: 42,
      chatType: 'private',
      messageId: 1,
      fromId: 42,
      fromName: 'Paulo',
      text: 'How is the site doing?',
    })
  })

  it('reads the group, its title, and the message the sender replies to', () => {
    const update = {
      update_id: 8,
      message: {
        message_id: 60,
        date: 0,
        from: { id: 5, is_bot: false, first_name: 'Ana' },
        chat: { id: -100, type: 'supergroup', title: 'Growth' },
        text: 'make it shorter',
        reply_to_message: { message_id: 55, date: 0, from: { id: 900, is_bot: true } },
      },
    }
    expect(readMessageUpdate(update)).toEqual({
      updateId: 8,
      chatId: -100,
      chatType: 'supergroup',
      chatTitle: 'Growth',
      messageId: 60,
      fromId: 5,
      fromName: 'Ana',
      text: 'make it shorter',
      replyToFromId: 900,
      replyToMessageId: 55,
    })
  })

  it('keeps the forum topic of a topic message', () => {
    const update = {
      update_id: 9,
      message: {
        message_id: 61,
        date: 0,
        message_thread_id: 7,
        is_topic_message: true,
        from: { id: 5, is_bot: false, first_name: 'Ana' },
        chat: { id: -100, type: 'supergroup', title: 'Growth', is_forum: true },
        text: '@loopgtm_bot numbers?',
      },
    }
    expect(readMessageUpdate(update)?.topicId).toBe(7)
  })

  it('does not take the thread of a reply chain in a plain supergroup for a topic', () => {
    const update = {
      update_id: 10,
      message: {
        message_id: 62,
        date: 0,
        message_thread_id: 40,
        from: { id: 5, is_bot: false, first_name: 'Ana' },
        chat: { id: -100, type: 'supergroup', title: 'Growth' },
        text: 'ok',
        reply_to_message: { message_id: 40, date: 0, from: { id: 6, is_bot: false } },
      },
    }
    expect(readMessageUpdate(update)?.topicId).toBeUndefined()
  })

  it('ignores an update without text, an edit, a channel post, and anything not JSON', () => {
    const photo = privateUpdate(1, 'x')
    expect(
      readMessageUpdate({ update_id: 8, message: { ...photo.message, text: undefined } }),
    ).toBeNull()
    expect(readMessageUpdate({ update_id: 9, edited_message: photo.message })).toBeNull()
    expect(
      readMessageUpdate({
        update_id: 11,
        message: { ...photo.message, chat: { id: -5, type: 'channel', title: 'News' } },
      }),
    ).toBeNull()
    expect(readMessageUpdate('not json')).toBeNull()
  })

  it('reads a job queued before groups as a private message', () => {
    const old = telegramMessageSchema.parse({ updateId: 1, chatId: 42, fromId: 42, text: 'hi' })
    expect(old.chatType).toBe('private')
  })
})

describe('reading a group that became a supergroup', () => {
  const service = (chat: { id: number; type: string }, fields: Record<string, number>) => ({
    update_id: 20,
    message: { message_id: 1, date: 0, from: { id: 5, is_bot: false }, chat, ...fields },
  })

  it('reads the new chat from the notice Telegram posts in the old group', () => {
    const update = service({ id: -555, type: 'group' }, { migrate_to_chat_id: -100555 })
    expect(readMigrationUpdate(update)).toEqual({
      updateId: 20,
      fromChatId: -555,
      toChatId: -100555,
    })
  })

  it('reads the old chat from the notice Telegram posts in the new supergroup', () => {
    const update = service({ id: -100555, type: 'supergroup' }, { migrate_from_chat_id: -555 })
    expect(readMigrationUpdate(update)).toEqual({
      updateId: 20,
      fromChatId: -555,
      toChatId: -100555,
    })
  })

  it('reads no migration from a text message', () => {
    expect(readMigrationUpdate(privateUpdate(42, 'hi'))).toBeNull()
  })
})

describe('reading a button press from a webhook update', () => {
  it('reads who pressed what, under which message of which chat', () => {
    const update = {
      update_id: 12,
      callback_query: {
        id: 'q1',
        data: 'approve:abc',
        chat_instance: 'c',
        from: { id: 42, is_bot: false, first_name: 'Paulo' },
        message: { message_id: 9, date: 0, chat: { id: 42, type: 'private' } },
      },
    }
    expect(readButtonUpdate(update)).toEqual({
      updateId: 12,
      callbackId: 'q1',
      fromId: 42,
      chatId: 42,
      messageId: 9,
      data: 'approve:abc',
    })
  })

  it('ignores a press with no message and any other update', () => {
    expect(
      readButtonUpdate({
        update_id: 13,
        callback_query: { id: 'q', data: 'x', chat_instance: 'c', from: { id: 1, is_bot: false } },
      }),
    ).toBeNull()
    expect(readButtonUpdate(privateUpdate(1, 'hi'))).toBeNull()
  })
})
