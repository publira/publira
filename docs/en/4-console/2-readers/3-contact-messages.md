---
title: Contact messages
description: Assign, answer, and keep track of the messages readers send through the site's contact form, and receive their replies.
published: 2026-10-21
updated: 2027-01-02
---

Readers write to the site from **Contact**, linked at the foot of every page of the site and in the app, signed in or not. They give the email address an answer should go to, an optional subject of up to 200 characters, and a message of up to 4000. A signed-in reader's address is filled in for them and can be changed. Once the message is sent, the site and the app both show the message's **Reference**, a short code such as 7K3MA-9QXTB that the reader can copy and quote if they get in touch about it again.

The site also mails the reader an acknowledgement at the address they gave, in the tenant's default language, with the message's reference and when it was received. It quotes the subject and the message only when the reader was signed in and gave their account's own confirmed address: any other address may be somebody else's.

A new message is mailed to every active Tenant admin at their account's address, with the reader's address, the subject, and the whole message. Editors and Auditors are not mailed, since they cannot open **Contact messages**, and neither is a suspended account. A tenant with no active Tenant admin sends the mail to nobody; the message still waits in **Contact messages**. The console itself shows no count or notification for a new message, so check **Contact messages** or keep an eye on that mail.

**Contact messages** lists the messages newest first, twenty to a page, with **Subject**, **From**, **Reply to**, **Status**, **Assignee**, and **Received**. **From** names the reader's account when they were signed in, and reads **Guest** otherwise. **Status** follows from the message, and is never set by hand:

| Status          | When                                        |
| --------------- | ------------------------------------------- |
| **Unhandled**   | Not handled, and nobody is assigned         |
| **In progress** | Not handled, and a Tenant admin is assigned |
| **Handled**     | Marked handled, or answered                 |

![The Contact messages list: the Status filter, the Reference field with Find, and a row for each message with its subject, sender, reply-to address, status, assignee, and when it was received.](./contact-messages-list.png)

### Finding a message by its reference

Every message has a reference, a short code such as 7K3MA-9QXTB, which the acknowledgement and the mail of an answer carry. When a reader quotes one, type it into **Reference** and choose **Find**. Capital or small letters, the hyphen, and spaces make no difference, and the search covers every message whatever its status. A message that arrived before the site gave out references has none until it is answered.

## Answering a message

1. Open the message from **Contact messages**.
2. Under **Assignment**, choose **Assign to me**, or pick a Tenant admin and choose **Save assignee**, so the others know it is being dealt with. Only Tenant admins can be assigned.
3. Write the answer under **Answer**, up to 4000 characters, and choose **Send answer**. The hint under **Answer** shows the reference the mail includes, so there is no need to write it yourself.

![A contact message in progress: the message with its reference and Mark handled, the Reader's account section with Open the reader's page, Answers and replies with the Answer field and Send answer, Assignment with Assign to me and Save assignee, and the Staff note with Save note.](./contact-messages-message.png)

The answer is saved under **Answers and replies**, the message becomes **Handled**, and `publira worker` mails the answer to the message's **Reply to** address:

- through the mail server set up under [Email](../3-setup/7-email.md), from its address, or through the platform's until the tenant has one of its own;
- with the subject "Re:" and the reader's subject, or "Re: Your message to" the site when they gave none;
- with the reader's message quoted under the answer;
- with the message's reference, the code the reader was shown when the message was sent, which the reader can quote to say which message they mean;
- in the tenant's default language, whatever language the reader wrote in.

The console does not show whether the mail was delivered. If the mail settings are wrong, the answer stays saved and the message **Handled** while the mail is never sent, so when the tenant sends through its own server, check it with **Test the connection** under **Outgoing email** before answering readers. Answers to one address are limited in number per hour and per day, like all mail the console sends.

## Looking up what the reader has

A question about a payment or an episode that does not open is answered from the reader's account. When the reader was signed in as they sent the message, **Reader's account** on the message has **Open the reader's page**, which opens [their page](./1-accounts.md#the-reader-page) in a new tab, so an answer you have started writing stays where it is. Look there under:

| Section | What to look up there |
| --- | --- |
| **Purchases** | What they paid for, whether it still opens what it bought, and whether it was refunded |
| **Subscriptions** | Which plan they subscribe to, whether and until when it lets them read, and whether it is set to cancel or has ended |
| **Access tickets** | The tickets the staff issued to them, and whether each is still valid |
| **Free if you wait** | When their next free ticket on a series is ready, and which episodes their tickets have open |

A message from a **Guest** links to no account, even when a reader has the same address as its **Reply to**. Anyone can type an address into the form, so the match does not show who is asking. Make sure of that before you answer with anything from an account.

## When the reader writes back

Where a reader's reply goes depends on whether the **Inbound email** section of **Integrations** › **Email** is **Ready**, which [Readers' replies to contact messages](../3-setup/7-email.md#readers-replies-to-contact-messages) walks through setting up:

- **Until it is Ready**, the answer's reply address is your own account's email address. The reader's reply arrives in your own mailbox. It is not recorded in the console, and the message stays **Handled**: answer from your mail, or from the console again.
- **Once it is Ready**, the reply address is one of the site's own, made for that message. The reader's reply is recorded under **Answers and replies** as "Reply from" their address, the message is reopened, and the Tenant admins are mailed as for a new message. A reply that arrives after that, before anyone answers the message or marks it handled, is recorded without another mail. The replies recorded under one message, and under all of the tenant's messages together, are limited per hour and per day by the operator; a reply past the limit is not recorded, and the reader is not told.

The hint under **Answer** says which of the two applies to the tenant.

## Keeping track

- **Staff note** is one note the Tenant admins share about the message, up to 4000 characters. Readers never see it. Saving replaces it for everyone, and saving it empty clears it.
- **Mark handled** marks a message dealt with without answering it, such as spam. **Reopen** returns it to **In progress** or **Unhandled**. Neither changes the assignee.

Messages are never deleted: there is no retention period for them. A message from a reader who later deletes their account is kept, and shows as from **Guest**. Marking handled, reopening, assigning, editing the note, and answering are recorded in the audit log; the text of an answer is not.
