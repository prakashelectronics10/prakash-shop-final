# WhatsApp marketing campaigns

Open **Admin → Marketing** to compose a campaign around a published website update. **Admin → Offers → Send on WhatsApp** preloads the selected offer's title, description, picture, validity and coupon. Review the recipients and estimate before confirming the campaign.

## Meta template

- `WHATSAPP_MARKETING_TEMPLATE_ID` defaults to `1629431965178624`. Use the ID from the same WhatsApp Business Account as the sender. The app reads the approved name and language from Meta.
- The template uses the Marketing category, an image header, body variables `{{1}}` for the title and `{{2}}` for the details, and a dynamic website button at `https://prakashshop.in/updates/{{1}}`.
- If the template has a Copy Code button, the app supplies the offer's coupon through that button. For offers without a coupon, configure `WHATSAPP_MARKETING_NO_CODE_TEMPLATE_ID` with an approved template using the same header, body and URL layout. Remove Copy Code from the alternate template.
- The marketing screen shows the template's current status. A campaign requires an approved, compatible template.
- The approved offer template currently includes an encoded placeholder before its dynamic URL variable. The storefront redirects that URL to the published offer's canonical page. When creating another template in a form that appends the variable itself, enter the fixed prefix `https://prakashshop.in/updates/`.

## Recipients and billing

The audience lists WhatsApp contacts for the selected sender. Marketing is available for Indian mobile numbers with recorded opt-in. Customers can send `START OFFERS` to opt in or `STOP` to opt out. For manually added numbers, record consent already given by the customer. The queue checks permission again for each recipient before delivery.

The estimate uses ₹0.8631 per billable delivered marketing message to the India market, based on the rate card effective 1 October 2026. The campaign separates accepted messages awaiting a receipt from confirmed deliveries and failures. Final charges come from Meta billing. [Meta rates](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing#rate-cards-and-volume-tiers) · [WhatsApp messaging policy](https://whatsappbusiness.com/policy/)

Meta can accept the send request and then decline delivery with error `131049`. The campaign shows that recipient's failure and excludes the recipient from new sends for at least 24 hours after the refusal. Other eligible recipients continue normally. Meta may apply the limit for longer. [Meta error codes](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes)
