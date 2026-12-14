function customerCanViewMessages(booking) {
  return Boolean(booking.customerAppAccount || booking.customerPushVerifiedWhatsApp);
}

function bookingCustomerMessages(booking) {
  return (booking.customerMessages || []).map((message) => ({
    id: String(message._id),
    body: message.body,
    createdAt: message.createdAt,
  }));
}

module.exports = { bookingCustomerMessages, customerCanViewMessages };
