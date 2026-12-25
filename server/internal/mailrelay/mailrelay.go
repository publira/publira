// Package mailrelay names whose SMTP settings a mail goes out with, as
// notification_email_deliveries.relay stores it: the worker records one with
// every notification mail, and a provider's report of a bounce or a complaint
// is matched only among the mails of the relay whose endpoint it arrived at.
package mailrelay

const (
	// Tenant is a tenant's own SMTP settings.
	Tenant = "tenant"
	// Platform is the platform's, which every tenant without its own sends
	// through.
	Platform = "platform"
)
