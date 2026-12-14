package server

import (
	"context"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"syscall"
	"time"
)

var imageGlobalIPv6 = netip.MustParsePrefix("2000::/3")

// Special-use ranges that can pass IsGlobalUnicast and IsPrivate.
var imageNonPublicRanges = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001::/23"),
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("3fff::/20"),
}

func newDirectImageTransport() *http.Transport {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	// A forward proxy could resolve and connect to a different destination.
	transport.Proxy = nil
	dialer := &net.Dialer{
		Timeout:   nativeImageTimeout,
		KeepAlive: 30 * time.Second,
		ControlContext: func(_ context.Context, _, address string, _ syscall.RawConn) error {
			// The dialer supplies the exact resolved TCP address before connect.
			return checkImageDialAddress(address)
		},
	}
	transport.DialContext = dialer.DialContext
	return transport
}

func checkImageDialAddress(address string) error {
	target, err := netip.ParseAddrPort(address)
	ip := target.Addr().Unmap()
	if err != nil || ip.Zone() != "" || !ip.IsGlobalUnicast() || ip.IsPrivate() || (ip.Is6() && !imageGlobalIPv6.Contains(ip)) ||
		slices.ContainsFunc(imageNonPublicRanges, func(prefix netip.Prefix) bool { return prefix.Contains(ip) }) {
		return invalid("Image proxy requires a public destination")
	}
	return nil
}
