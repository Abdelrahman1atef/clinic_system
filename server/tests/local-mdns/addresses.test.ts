import type { NetworkInterfaceInfo } from 'node:os';

import { ipv4ToInt, isAdvertisableIpv4, sameSubnet, selectAdvertisedAddresses } from '../../src/modules/local-mdns/mdns.addresses';

/**
 * 079 (T029, WP-06): which address the clinic publishes. The owner's rule is one line - the adapter that holds the default route - and these are the
 * cases where a machine has more than one answer.
 */

const adapter = (address: string, netmask = '255.255.255.0', overrides: Partial<NetworkInterfaceInfo> = {}): NetworkInterfaceInfo =>
  ({
    address,
    netmask,
    family: 'IPv4',
    mac: '00:00:00:00:00:00',
    internal: false,
    cidr: null,
    ...overrides,
  }) as NetworkInterfaceInfo;

describe('what counts as an address a clinic workstation could reach', () => {
  it('accepts the private ranges a clinic actually uses', () => {
    expect(isAdvertisableIpv4('192.168.1.20')).toBe(true);
    expect(isAdvertisableIpv4('10.4.0.7')).toBe(true);
    expect(isAdvertisableIpv4('172.20.1.9')).toBe(true);
  });

  it('refuses loopback, link-local, carrier NAT, multicast and the unspecified address', () => {
    expect(isAdvertisableIpv4('127.0.0.1')).toBe(false);
    expect(isAdvertisableIpv4('169.254.13.9')).toBe(false);
    expect(isAdvertisableIpv4('100.64.0.1')).toBe(false);
    expect(isAdvertisableIpv4('224.0.0.251')).toBe(false);
    expect(isAdvertisableIpv4('0.0.0.0')).toBe(false);
  });

  it('refuses something that is not an address at all', () => {
    expect(isAdvertisableIpv4('clinic.local')).toBe(false);
    expect(isAdvertisableIpv4('192.168.1')).toBe(false);
    expect(isAdvertisableIpv4('192.168.1.300')).toBe(false);
  });

  it('reads an address as a number, which is what a netmask comparison needs', () => {
    expect(ipv4ToInt('192.168.1.20')).toBe(3232235796);
    expect(ipv4ToInt('255.255.255.0')).toBe(4294967040);
    expect(ipv4ToInt('192.168.1.256')).toBeNull();
  });
});

describe('the addresses published under the clinic name', () => {
  it('publishes the default-route address first and leaves the other adapters alone', () => {
    const interfaces = {
      Ethernet: [adapter('192.168.1.20')],
      'vEthernet (WSL)': [adapter('172.28.96.1', '255.255.240.0')],
      'Tailscale': [adapter('100.101.102.103', '255.192.0.0')],
      'Loopback Pseudo-Interface 1': [adapter('127.0.0.1', '255.0.0.0', { internal: true })],
    };
    expect(selectAdvertisedAddresses(interfaces, '192.168.1.20')).toEqual(['192.168.1.20']);
  });

  it('publishes a second address only when it is on the same subnet as the primary, which is a second NIC on one LAN', () => {
    const interfaces = {
      Ethernet: [adapter('192.168.1.20')],
      'Ethernet 2': [adapter('192.168.1.21')],
      'Wi-Fi (another network)': [adapter('10.0.0.5')],
    };
    expect(selectAdvertisedAddresses(interfaces, '192.168.1.20')).toEqual(['192.168.1.20', '192.168.1.21']);
  });

  it('compares subnets by the adapters own netmasks, not by the first three octets', () => {
    const interfaces = {
      Ethernet: [adapter('10.1.5.20', '255.255.0.0')],
      'Ethernet 2': [adapter('10.1.9.21', '255.255.0.0')],
      'Ethernet 3': [adapter('10.2.9.22', '255.255.0.0')],
    };
    expect(selectAdvertisedAddresses(interfaces, '10.1.5.20')).toEqual(['10.1.5.20', '10.1.9.21']);
  });

  it('publishes nothing when the default route is not an address of this machine and there is more than one to choose from', () => {
    // The shape this exists for: the route points at a VPN adapter, and the LAN address is one of several. A guess here is the outage, so it is silence.
    const interfaces = {
      Ethernet: [adapter('192.168.1.20')],
      'vEthernet (Default Switch)': [adapter('172.20.48.1', '255.255.240.0')],
    };
    expect(selectAdvertisedAddresses(interfaces, '10.8.0.6')).toEqual([]);
  });

  it('publishes the only address a single-homed machine has, even with no default route at all', () => {
    const interfaces = { Ethernet: [adapter('192.168.1.20')] };
    expect(selectAdvertisedAddresses(interfaces, null)).toEqual(['192.168.1.20']);
  });

  it('publishes nothing on a machine with no usable address, which is what an adapter with no lease looks like', () => {
    const interfaces = {
      Ethernet: [adapter('169.254.13.9')],
      'Loopback Pseudo-Interface 1': [adapter('127.0.0.1', '255.0.0.0', { internal: true })],
    };
    expect(selectAdvertisedAddresses(interfaces, null)).toEqual([]);
  });

  it('publishes an address once, even when two adapters report it', () => {
    const interfaces = { Ethernet: [adapter('192.168.1.20')], 'Ethernet 2': [adapter('192.168.1.20')] };
    expect(selectAdvertisedAddresses(interfaces, '192.168.1.20')).toEqual(['192.168.1.20']);
  });

  it('reads the family the way both current and older Node report it', () => {
    const asNumber = { Ethernet: [adapter('192.168.1.20', '255.255.255.0', { family: 4 as unknown as 'IPv4' })] };
    expect(selectAdvertisedAddresses(asNumber, '192.168.1.20')).toEqual(['192.168.1.20']);
    const ipv6 = { Ethernet: [adapter('fe80::1', 'ffff:ffff:ffff:ffff::', { family: 'IPv6' })] };
    expect(selectAdvertisedAddresses(ipv6, 'fe80::1')).toEqual([]);
  });

  it('says two adapters are on one network only when their masks agree', () => {
    expect(sameSubnet({ address: '10.1.5.20', netmask: '255.255.0.0' }, { address: '10.1.9.21', netmask: '255.255.0.0' })).toBe(true);
    expect(sameSubnet({ address: '10.1.5.20', netmask: '255.255.0.0' }, { address: '10.1.9.21', netmask: '255.255.255.0' })).toBe(false);
  });
});
