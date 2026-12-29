# Security and privacy

This is a local command-line tool, not a hardened public scanning service. Only scan permitted, trusted sites using a fresh browser context. Never scan authenticated or sensitive URLs. HTTP GET requests and embedded resources may still have side effects.

Do not submit credentials, production scan reports, private URLs or customer information in public GitHub issues. Use GitHub's private vulnerability reporting feature if available; otherwise open an issue requesting a private contact channel without disclosing the vulnerability or any exploit details.

When contributing security fixes, use synthetic local fixtures and verify that the tool does not overwrite reports, expose private data, or initiate state-changing user actions.
