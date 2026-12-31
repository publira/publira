---
title: Object storage
description: Choose the bucket every uploaded image is kept in, how Publira signs in to it, and how images are delivered and cached.
published: 2026-10-06
updated: 2026-12-31
---

Every image the install keeps — covers, episode pages, author photos, each tenant's logo — is stored in one bucket shared by every tenant: an S3-compatible one, or a Google Cloud Storage bucket reached through Cloud Storage's own API. `publiractl setup` saved that bucket. This page explains each of its settings, how to test them, and how to change them later, and how the stored images reach readers.

Every `publiractl` command here is shown bare; run it the way [The Platform Console and publiractl](./1-platform-console.md#choosing-between-them) describes, with `PUBLIRA_PLATFORM_DB_URL` set to the `publira_platform` connection and the same `PUBLIRA_SECRET_ENCRYPTION_KEYS` and `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID` the processes run with. Every flag is in the [`publiractl` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#storage).

## The bucket

Publira does not create the bucket. Create it with your provider first, empty, and give the credential Publira uses permission to upload, read, list, and delete objects in it. Nothing has to make the bucket public: readers never fetch from it directly.

The settings name the bucket and how to reach it:

| Setting | `publiractl storage set` | Platform Console |
| --- | --- | --- |
| An S3-compatible store | `--backend s3`, or no `--backend` | **S3-compatible storage** under **Storage service** |
| The bucket's name | `--bucket` | **Bucket** |
| Its region | `--region` | **Region** |
| The address of a store other than Amazon S3 | `--endpoint` | **Endpoint** |
| Addressing the bucket in the URL path rather than in the host name | `--force-path-style` | **Use path-style addressing** |
| The URL stored objects are readable from | `--public-base-url` | **Public base URL (optional)** |

![The Object storage form from Bucket to Use path-style addressing: Bucket, Region, Public base URL (optional), and, under Options for S3-compatible providers, Endpoint and Use path-style addressing.](./object-storage-bucket.png)

For a bucket on Amazon S3, give the bucket and its region and leave the rest out.

For another S3-compatible store — Cloudflare R2, MinIO, RustFS, or a provider's object storage — give its S3 API address as the endpoint, and turn on path-style addressing when the provider asks for it, as most self-hosted stores do. A store with no regions still needs a value for the region; enter the one its documentation recommends, and `us-east-1` when it recommends none.

Leave the public base URL empty. Images are always delivered through `publira server`, as [How images reach readers](#how-images-reach-readers) describes, whatever it holds.

## The credential

Publira signs every request to the bucket in one of two ways.

**An access key** saved with the settings: an access key ID and its secret access key, issued by your provider. The secret is stored encrypted with the install's encryption keys, so every process that reaches the bucket has to run with those keys, and it is never shown again once saved. This is the usual choice for a store other than Amazon S3, and the only one for an install whose processes have no credential of their own.

**The credential each process finds for itself**, with no key saved. Each process signs the way the AWS SDK does on its own: `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` in its environment, a web identity token, or the instance role of the machine it runs on. This keeps every long-lived secret out of the database on AWS, but then `publira server`, `publira worker`, and the `publiractl` you run all need that credential: the server uploads and reads images, the worker deletes the ones nothing uses any more, and `publiractl storage test` signs as well.

In the Platform Console, **Credentials** offers the two as **Use an access key** and **Use each server's own credentials**. With `publiractl storage set`, giving `--access-key-id` saves a key, with the secret read from a file with `--secret-access-key-file`, from stdin with `--secret-access-key-stdin`, from a masked prompt, or, where the platform sets secrets only as environment variables, from one with `--secret-access-key-env`; `--access-key-id ""` signs with each process's own credential and removes a saved key.

![Credentials: Use each server's own credentials, and Use an access key, each with what it means.](./object-storage-credentials.png)

## Google Cloud Storage

An install on Google Cloud — Cloud Run, GKE, or Compute Engine — can keep its images in a Cloud Storage bucket reached through Cloud Storage's own API, signing as a service account instead of with an HMAC key. Create the bucket in the location you want it kept, and grant the service account Publira signs as the Storage Object User role (`roles/storage.objectUser`) on it, which allows uploading, reading, listing, and deleting objects.

| Setting | `publiractl storage set` | Platform Console |
| --- | --- | --- |
| Cloud Storage as the store | `--backend gcs` | **Google Cloud Storage** under **Storage service** |
| The bucket's name | `--bucket` | **Bucket** |
| The URL stored objects are readable from | `--public-base-url` | **Public base URL (optional)** |

A Cloud Storage bucket has no region, endpoint, or path style to set, and no access key: `--region`, `--endpoint`, `--force-path-style`, and the access key flags are refused alongside `--backend gcs`, and choosing **Google Cloud Storage** in the Platform Console takes those fields off the form. Leave the public base URL empty, as for any other bucket.

Publira signs every request to the bucket as a service account, in one of two ways.

**The credential each process finds for itself**, with no key saved. Each process signs as Google's client libraries do on their own, through Application Default Credentials: the service account attached to the Cloud Run service, the GKE workload's service account through Workload Identity Federation, the Compute Engine instance's service account, or the key file `GOOGLE_APPLICATION_CREDENTIALS` names. No long-lived key is stored anywhere, which makes this the usual choice on Google Cloud. As with an S3 store, `publira server`, `publira worker`, and the `publiractl` you run all need that credential.

**A service account key** saved with the settings: the JSON key file Google Cloud issues for the service account. It is read from a file with `--service-account-key-file`, from stdin with `--service-account-key-stdin`, or, where the platform sets secrets only as environment variables, from one with `--service-account-key-env`, and never asked for at a prompt. It is stored encrypted with the install's encryption keys, like a secret access key, and never shown again once saved. Only a key of the `service_account` type is accepted.

In the Platform Console, **Credentials** offers the two as **Use each server's own Google credential** and **Use a service account key**. A key is chosen as the JSON key file under **Service account key**; once saved, it shows as **Saved (hidden)**, and **Replace key** takes a new file in its place.

![The Object storage form with Google Cloud Storage chosen under Storage service: Bucket, Public base URL (optional), and Credentials with Use a service account key chosen and a Service account key file to choose.](./object-storage-cloud-storage.png)

With `publiractl`:

```bash
publiractl storage set --backend gcs --bucket publira-images
publiractl storage test
```

Leaving the key flags out keeps a saved key, and signs with each process's own credential when none is saved; `--no-service-account-key` removes a saved key. `publiractl setup` takes the same key flags. `--create-bucket` creates S3 buckets only: create a Cloud Storage bucket yourself, where Google is to keep it.

## Testing the connection

The test uploads a small object, reads it back, lists it, and deletes it, which is everything Publira does with the bucket, and reports each of the four steps.

- In the Platform Console, **Test connection** under **Storage** tests the values in the form, before they are saved. It runs from `publira server`.
- `publiractl storage test` tests the settings already saved, from wherever `publiractl` runs, and exits `1` when a step fails.

A failure names the step and why: a credential the store refused, a permission the key lacks for one operation, a bucket that was not found under that name, region, and endpoint, or an endpoint that could not be reached. Since the console's test and the command run on different machines, a firewall that lets one reach the store and not the other shows up as a test that passes in one and fails in the other; it is `publira server` and `publira worker` that have to reach it.

![A connection test that failed: Upload failed because the bucket wasn't found, and Read back, List, and Delete were not run.](./object-storage-connection-test.png)

## Changing the settings

### From the Platform Console

Choose **Storage** under **Services** in the sidebar. The screen shows the saved settings, with a saved secret or service account key as **Saved (hidden)**. Change the values, choose **Test connection**, and save with **Save storage settings**. To use a different access key, choose **Replace access key** and enter the access key ID and the secret together; the saved secret only goes with the ID it was saved with. To use a different service account key, choose **Replace key** and choose the new key file.

![Credentials with an access key saved: Use an access key, the Access key ID, the secret shown as Saved (hidden) with Replace access key, the connection test, and Save storage settings.](./object-storage-saved-access-key.png)

Choosing the other store under **Storage service** and saving replaces the whole configuration: a save keeps only the values the chosen store uses, and drops the other store's saved key or secret.

An Operator or a Super admin can test the connection and save; an Auditor sees the screen read-only.

### From publiractl

```bash
publiractl storage set \
  --bucket publira-images \
  --region ap-northeast-1 \
  --access-key-id AKIA... \
  --secret-access-key-file /run/secrets/aws-secret-access-key
publiractl storage test
publiractl storage show
```

`storage set` saves the flags it is given over the saved settings and keeps every other one, so name only what changes. An empty value clears its setting, as `--public-base-url ""` does, and `--force-path-style=false` goes back to addressing the bucket in the host name. A saved secret stays with the access key ID it was saved with, and a saved service account key stays until another is given or `--no-service-account-key` removes it. Naming another `--backend` keeps none of the saved store's settings, as choosing the other store in the Platform Console does. When the settings were saved by someone else after `storage set` read them, it saves nothing and says so; run it again to apply your flags over theirs.

### When a change takes effect

Every process reads the settings again every 30 seconds, so a save reaches all of them within 30 seconds, with no restart. Each save and each test is recorded in **Audit logs**.

### Moving to another bucket

Saving a new bucket does not copy anything into it. Images uploaded so far stay in the old bucket, and the install looks for them in the new one, where they are not. Copy the objects across before you save, keeping their keys, then save, then copy once more to pick up whatever was uploaded during the first copy. With the AWS CLI, or your provider's equivalent:

```bash
aws s3 sync s3://publira-images s3://publira-images-new
publiractl storage set --bucket publira-images-new
aws s3 sync s3://publira-images s3://publira-images-new
```

For a Cloud Storage bucket, `gcloud storage rsync --recursive gs://publira-images gs://publira-images-new` does the same as `aws s3 sync`. Moving between an S3-compatible store and Cloud Storage is a move like any other: copy the objects with their keys, and save the new store with its `--backend`.

Nothing in the install touches the old bucket after the save. Keep it until the install has been serving from the new one for a while, then delete it yourself.

### Rotating the access key

Issue a new key with your provider, save it with `storage set` or **Replace access key**, test it, and only then revoke the old key. The processes move onto the new one within 30 seconds of the save, so revoking the old key sooner leaves a window in which uploads and image reads fail. Work that began before then, such as an upload of several pages, finishes with the old key, so let it end first as well. A saved service account key is rotated the same way: create a new key for the service account, save it with `storage set --service-account-key-file` or **Replace key**, test it, and then delete the old one.

## How images reach readers

Readers' browsers and the app fetch images from `/images` on the tenant's own host names, which the edge sends to `publira server`, as [Routing](../2-deployments/4-edge/index.md#routing) requires. For each request the server:

1. Checks that the reader may see the image. An episode page is shown only to a reader the episode is free for or who has unlocked it, and a page of an unpublished episode only to the tenant's staff in its console.
2. Reads the original from the bucket and scales it down to the size the page asked for, as a JPEG or a PNG. With [`image-processor`](../2-deployments/2-installing.md#the-image-processing-service-with-image-processor) turned on, that process does the resizing and also converts the image to WebP or AVIF, whichever the browser accepts, which takes fewer bytes. For a browser that accepts neither, the image stays a JPEG or a PNG.
3. Keeps the converted result in the conversion cache, so the next request for the same image at the same size does not read the bucket or convert again.
4. Encrypts an episode page before sending it to a reader, so what the browser receives is not an image file that can be saved and opened elsewhere. Covers, logos, and the other images are sent as they are.

This is why the bucket needs no public access, no CDN in front of it, and no converted copies made in advance. It holds each uploaded image in a few sizes, and, when [`image-processor`](../2-deployments/2-installing.md#the-image-processing-service-with-image-processor) made them, a page, a cover, or a banner in HDR or in a wide gamut such as Display P3 once more, as a master of up to 20 MiB that keeps its colors.

### The conversion cache

The conversion cache is kept in the Valkey or Redis server `publira server` is given as `PUBLIRA_REDIS_URL`, shared by every instance of the server. Without one it is kept in each instance's memory, which works for a single instance and makes each additional instance convert every image again.

A converted image is kept for one hour unless `PUBLIRA_IMAGE_CACHE_TTL` on `publira server` says otherwise, as a duration such as `6h` or a number of seconds. A longer time reads the bucket and converts less often, at the cost of memory in Valkey; a shorter one does the opposite. Each image response carries `X-Publira-Image-Cache: hit` or `miss`, which shows whether the cache is doing its job.

The other image variables are in the [`publira server` reference](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#image-delivery).
