import { describe, expect, it, vi, beforeEach } from 'vitest'
import type DanteInstance from '../../main.js'
import { ch, ip, name } from '../../tests/ids.js'

/**
 * The log is the only view into a running module, so these pin the lines an operator relies on:
 * a device arriving and leaving, a rename, and a route moving. They assert what the line says, not
 * just that something was logged - a message that stops naming the device is no more use than none.
 */

const captured: { level: string; scope: string; text: string }[] = []

/**
 * Records what the api loggers emit. The modules capture their logger at import time, so the
 * factory has to be replaced before they load - hence the mock plus dynamic import below.
 */
vi.mock('@companion-module/base', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@companion-module/base')>()
	const record = (scope: string, level: string) => (text: unknown) =>
		captured.push({ level, scope, text: String(text) })
	return {
		...actual,
		createModuleLogger: (scope: string) => ({
			info: record(scope, 'info'),
			warn: record(scope, 'warn'),
			debug: record(scope, 'debug'),
			error: record(scope, 'error'),
			trace: record(scope, 'trace'),
		}),
	}
})

const { danteDiscovery, destroyDevice, markChannelsSettling, parseReply, updateChannelChoices, updateDeviceChoice } =
	await import('../index.js')
const { DANTE_CONST } = await import('../const.js')
type DevicesData = import('../index.js').DevicesData

beforeEach(() => {
	captured.length = 0
})

/** The lines logged at a given level, as plain strings. */
function at(level: string): string[] {
	return captured.filter((entry) => entry.level === level).map((entry) => entry.text)
}

/**
 * Device records as plain fixture data. The parsers brand the names and channel numbers they read
 * off the wire; a fixture literal cannot, so this stands in for them.
 */
function devices(records: Record<string, object> = {}): DevicesData {
	return records
}

function instance(records: Record<string, object> = {}, verbose = false): DanteInstance {
	return {
		devicesData: devices(records),
		devicesChoices: [],
		txChannelsChoices: {},
		rxChannelsChoices: {},
		videoTxChannelsChoices: {},
		videoRxChannelsChoices: {},
		txFriendlyNameRefreshCounter: 0,
		counter: Buffer.from('0000', 'hex'),
		mac: Buffer.from('aabbccddeeff', 'hex'),
		sockets: {},
		mdns: { query: vi.fn() },
		debug: verbose,
		timeout: 3000,
		config: { mac: 'x', interval: 1000, timeoutInterval: 3000, createVariables: ['device'], verbose },
		setActionDefinitions: vi.fn(),
		setFeedbackDefinitions: vi.fn(),
		setVariableDefinitions: vi.fn(),
		setVariableValues: vi.fn(),
		checkFeedbacks: vi.fn(),
		checkFeedbacksById: vi.fn(),
		checkAllFeedbacks: vi.fn(),
		log: vi.fn(),
		updateStatus: vi.fn(),
	} as unknown as DanteInstance
}

function srvResponse(deviceName: string) {
	return {
		answers: [{ type: 'SRV' as const, name: `${deviceName}._netaudio-arc._udp.local`, data: { port: 4440 } }],
		additionals: [],
	}
}

describe('device rename', () => {
	it('replaces the old dropdown entry rather than leaving both', () => {
		// updateDeviceChoice reads the outgoing name off the device record for its log line, so
		// assigning the new name first would misreport the rename
		const self = instance()
		const rinfo = { address: ip('10.0.0.5') } as never

		danteDiscovery(self, srvResponse('OldName'), rinfo)
		expect(self.devicesChoices).toEqual([{ id: 'OldName', label: 'OldName' }])

		danteDiscovery(self, srvResponse('NewName'), rinfo)
		expect(self.devicesChoices).toEqual([{ id: 'NewName', label: 'NewName' }])
	})

	it('logs both names, since actions stored against the old one stop resolving', () => {
		const self = instance({ [ip('10.0.0.5')]: { name: 'OldName' } })

		updateDeviceChoice(self, ip('10.0.0.5'), name('NewName'))

		const line = at('info').find((text) => text.includes('renamed'))
		expect(line).toContain('OldName')
		expect(line).toContain('NewName')
		expect(line).toContain(ip('10.0.0.5'))
	})

	it('does not claim a rename when the name is merely confirmed', () => {
		const self = instance({ [ip('10.0.0.5')]: { name: 'SameName' } })

		updateDeviceChoice(self, ip('10.0.0.5'), name('SameName'))

		expect(at('info').filter((text) => text.includes('renamed'))).toEqual([])
	})
})

describe('channel renames', () => {
	function withChannels(names: string[]) {
		const rx: Record<string | number, unknown> = { count: names.length }
		names.forEach((name, index) => (rx[index + 1] = { number: index + 1, name }))
		return { [ip('10.0.0.5')]: { name: 'DeviceA', audioRx: rx } }
	}

	it('reports a renamed channel at info, naming both labels', () => {
		const self = instance(withChannels(['In 1', 'In 2']))
		updateChannelChoices(self, ip('10.0.0.5'), 'rx')

		captured.length = 0
		self.devicesData[ip('10.0.0.5')].audioRx![2].name = 'Talkback'
		updateChannelChoices(self, ip('10.0.0.5'), 'rx')

		const line = at('info').find((text) => text.includes('renamed'))
		expect(line).toContain('In 2')
		expect(line).toContain('Talkback')
		expect(line).toContain('DeviceA')
	})

	it('does not log the initial channel list at info, which is not a change', () => {
		const self = instance(withChannels(['In 1', 'In 2']))
		updateChannelChoices(self, ip('10.0.0.5'), 'rx')

		expect(at('info')).toEqual([])
	})
})

describe('device going offline', () => {
	it('says which device left and how long it was silent, without internal jargon', () => {
		const self = instance({ [ip('10.0.0.5')]: { name: 'DeviceA' } })

		destroyDevice(self, ip('10.0.0.5'))

		const line = at('warn').find((text) => text.includes('offline'))
		expect(line).toContain('DeviceA')
		expect(line).toContain(ip('10.0.0.5'))
		expect(line).toContain('3000ms')
		// the old wording leaked an implementation detail into an operator-facing line
		expect(line).not.toContain('Destroying references')
	})
})

describe('verbose diagnostics', () => {
	it('stay silent when verbose logging is off', () => {
		const self = instance({}, false)
		danteDiscovery(self, srvResponse('DeviceA'), { address: ip('10.0.0.5') } as never)

		expect(at('debug')).toEqual([])
	})

	it('keeps service ports out of the default log, being plumbing rather than network news', () => {
		const self = instance({}, false)
		danteDiscovery(self, srvResponse('DeviceA'), { address: ip('10.0.0.5') } as never)

		expect(at('info').filter((text) => text.includes('Port for service'))).toEqual([])
	})

	it('still reports service ports when verbose logging is on', () => {
		const self = instance({}, true)
		danteDiscovery(self, srvResponse('DeviceA'), { address: ip('10.0.0.5') } as never)

		expect(at('debug').some((text) => text.includes('Port for service ARC'))).toBe(true)
	})

	it('reports a device arriving at info either way, which is network news', () => {
		for (const verbose of [false, true]) {
			captured.length = 0
			const self = instance({}, verbose)
			danteDiscovery(self, srvResponse('DeviceA'), { address: ip('10.0.0.5') } as never)

			expect(
				at('info').some((text) => text.startsWith('Discovered DeviceA')),
				`verbose=${verbose}`,
			).toBe(true)
		}
	})

	it('report discovery detail when verbose logging is on', () => {
		const self = instance({}, true)
		danteDiscovery(self, srvResponse('DeviceA'), { address: ip('10.0.0.5') } as never)

		expect(at('debug').some((text) => text.includes('DeviceA'))).toBe(true)
	})
})

/**
 * A real receive-channel reply, so the route logging is exercised through the same parser the wire
 * uses rather than a stubbed shape. Layout per `parseRxChannels`: a 12-byte header, then one 20-byte
 * record per channel holding pointers into a string table appended after them.
 */
function rxReply(channels: { number: number; name: string; source?: string; channel?: string; status: number }[]) {
	const RECORD = 20
	const head = Buffer.alloc(12)
	const records = Buffer.alloc(RECORD * channels.length)
	const strings: Buffer[] = []
	let stringOffset = 12 + records.length

	/** Appends a string to the table and returns the pointer to it, or 0 for absent. */
	const intern = (value: string | undefined): number => {
		if (!value) return 0
		const at = stringOffset
		const buffer = Buffer.from(`${value}\0`, 'ascii')
		strings.push(buffer)
		stringOffset += buffer.length
		return at
	}

	channels.forEach((channel, index) => {
		const base = index * RECORD
		records.writeUInt16BE(channel.number, base + 0)
		records.writeUInt16BE(1, base + 4) // channel group, identical across records
		records.writeUInt16BE(intern(channel.channel), base + 6)
		records.writeUInt16BE(intern(channel.source), base + 8)
		records.writeUInt16BE(intern(channel.name), base + 10)
		records.writeUInt16BE(0, base + 12)
		records.writeUInt16BE(channel.status, base + 14)
	})

	const body = Buffer.concat([records, ...strings])
	head.writeUInt16BE(0x2729, 0)
	head.writeUInt16BE(12 + body.length, 2)
	head.writeUInt16BE(DANTE_CONST.COMMANDS.MESSAGE_TYPE_RX_CHANNEL_QUERY, 6)
	head.writeUInt8(channels.length, 11)
	return Buffer.concat([head, body])
}

describe('route changes', () => {
	const IP = ip('10.0.0.5')
	const rinfo = (reply: Buffer) => ({ address: IP, size: reply.length }) as never

	function deliver(self: DanteInstance, channels: Parameters<typeof rxReply>[0]) {
		const reply = rxReply(channels)
		parseReply(self, reply, rinfo(reply))
	}

	/** A device whose first receive page has already arrived, so the next one is a change. */
	function routed() {
		const self = instance({ [IP]: { name: 'DeviceA', ports: { ARC: 4440 } } })
		deliver(self, [{ number: 1, name: 'In 1', source: 'DeviceB', channel: 'Out 1', status: 9 }])
		captured.length = 0
		return self
	}

	it('parses the reply this test builds, so the assertions below mean something', () => {
		const self = instance({ [IP]: { name: 'DeviceA', ports: { ARC: 4440 } } })
		deliver(self, [{ number: 1, name: 'In 1', source: 'DeviceB', channel: 'Out 1', status: 9 }])

		expect(self.devicesData[IP].audioRx?.[1]).toMatchObject({
			name: 'In 1',
			sourceDevice: 'DeviceB',
			sourceChannel: 'Out 1',
		})
	})

	it('does not report the first sight of a route as a change', () => {
		const self = instance({ [IP]: { name: 'DeviceA', ports: { ARC: 4440 } } })
		deliver(self, [{ number: 1, name: 'In 1', source: 'DeviceB', channel: 'Out 1', status: 9 }])

		expect(at('info').filter((text) => text.includes('Route'))).toEqual([])
	})

	it('reports a route moving to a different source, naming both', () => {
		const self = routed()
		deliver(self, [{ number: 1, name: 'In 1', source: 'DeviceC', channel: 'Out 2', status: 9 }])

		const line = at('info').find((text) => text.startsWith('Route changed'))
		expect(line).toContain('DeviceA')
		expect(line).toContain('In 1')
		expect(line).toContain('DeviceC / Out 2')
		expect(line).toContain('DeviceB / Out 1')
	})

	it('reports a route being cleared', () => {
		const self = routed()
		deliver(self, [{ number: 1, name: 'In 1', status: 0 }])

		expect(at('info').find((text) => text.startsWith('Route changed'))).toContain('<- -')
	})

	it('reports a subscription that stops working without its source changing', () => {
		// the transmitter going offline flips the status while the names stay put
		const self = routed()
		deliver(self, [{ number: 1, name: 'In 1', source: 'DeviceB', channel: 'Out 1', status: 1 }])

		const line = at('info').find((text) => text.startsWith('Route lost'))
		expect(line).toContain('DeviceA')
		expect(line).toContain('DeviceB / Out 1')
	})

	it('reports it recovering again', () => {
		const self = routed()
		deliver(self, [{ number: 1, name: 'In 1', source: 'DeviceB', channel: 'Out 1', status: 1 }])
		captured.length = 0
		deliver(self, [{ number: 1, name: 'In 1', source: 'DeviceB', channel: 'Out 1', status: 9 }])

		expect(at('info').find((text) => text.startsWith('Route restored'))).toContain('DeviceB / Out 1')
	})

	it('stays quiet when a re-poll returns the same routing', () => {
		const self = routed()
		deliver(self, [{ number: 1, name: 'In 1', source: 'DeviceB', channel: 'Out 1', status: 9 }])

		expect(at('info').filter((text) => text.includes('Route'))).toEqual([])
	})
})

/**
 * A device does not hand over its channel list in one piece: it answers in pages, and its transmit
 * names arrive twice over - the plain names first, then the friendly names that supersede them
 * where one is set. Every one of those replies looks like a change to the reply before it, so
 * discovering a 32-channel device used to log a rename line per channel, at info, saying a name
 * nobody had touched had changed from nothing into itself.
 */
describe('channel names while a device is being discovered', () => {
	const IP = ip('10.0.0.5')
	const rinfo = (reply: Buffer) => ({ address: IP, size: reply.length }) as never

	/** A device whose channel count is known, so its channel list is the full width from the start. */
	function counted(rxCount: number) {
		return instance({ [IP]: { name: 'DeviceA', ports: { ARC: 4440 }, audioRx: { count: rxCount } } })
	}

	function deliverPage(self: DanteInstance, channels: Parameters<typeof rxReply>[0]) {
		const reply = rxReply(channels)
		parseReply(self, reply, rinfo(reply))
	}

	/** A device with transmit channels whose names have arrived, but no friendly names yet. */
	function withTxNames() {
		const self = instance({
			[IP]: {
				name: 'DeviceA',
				ports: { ARC: 4440 },
				audioTx: { count: 2, 1: { number: 1, name: '01' }, 2: { number: 2, name: '02' } },
			},
		})
		updateChannelChoices(self, IP, 'tx')
		captured.length = 0
		return self
	}

	it('reports the later pages of a first read as nothing at all', () => {
		const self = counted(4)
		deliverPage(self, [
			{ number: 1, name: 'In 1', status: 0 },
			{ number: 2, name: 'In 2', status: 0 },
		])
		deliverPage(self, [
			{ number: 3, name: 'In 3', status: 0 },
			{ number: 4, name: 'In 4', status: 0 },
		])

		expect(at('info')).toEqual([])
	})

	it('keeps remembered names while a returning device is re-read page by page', () => {
		vi.useFakeTimers()
		try {
			const self = counted(4)
			const pages = [
				[1, 2],
				[3, 4],
			].map((page) => page.map((number) => ({ number, name: `In ${number}`, status: 0 })))
			for (const page of pages) deliverPage(self, page)
			const labels = () => self.rxChannelsChoices[name('DeviceA')]?.map((choice) => choice.label)

			destroyDevice(self, IP)
			self.devicesData = counted(4).devicesData
			captured.length = 0

			deliverPage(self, pages[0])
			expect(labels()).toEqual(['In 1', 'In 2', 'In 3', 'In 4'])

			// a rename made while the device was away is still picked up, and is the only one reported
			deliverPage(self, [pages[1][0], { number: 4, name: 'Talkback', status: 0 }])
			expect(labels()).toEqual(['In 1', 'In 2', 'In 3', 'Talkback'])
			expect(captured.filter((entry) => entry.text.includes('renamed')).map((entry) => entry.text)).toEqual([
				"DeviceA receive channel 4 renamed: 'In 4' -> 'Talkback'",
			])
		} finally {
			vi.useRealTimers()
		}
	})

	it('forgets a remembered name once the channel is read as having none', () => {
		const self = counted(2)
		self.rxChannelsChoices[name('DeviceA')] = [
			{ id: ch(1), label: 'In 1' },
			{ id: ch(2), label: 'Talkback' },
		]
		deliverPage(self, [
			{ number: 1, name: 'In 1', status: 0 },
			{ number: 2, name: '', status: 0 },
		])

		expect(self.rxChannelsChoices[name('DeviceA')]?.map((choice) => choice.label)).toEqual(['In 1', ''])
	})

	it('keeps remembered transmit names when only a friendly-names reply without any has arrived', () => {
		const self = withTxNames()
		self.devicesData[IP].audioTx = { count: 2, 1: { number: ch(1), friendlyName: undefined } }
		updateChannelChoices(self, IP, 'tx')

		expect(self.txChannelsChoices[name('DeviceA')]?.map((choice) => choice.label)).toEqual(['01', '02'])
	})

	it('still records the fill at debug, so a verbose log can be read for it', () => {
		const self = counted(4)
		deliverPage(self, [{ number: 1, name: 'In 1', status: 0 }])
		deliverPage(self, [{ number: 3, name: 'In 3', status: 0 }])

		expect(at('debug').some((text) => text.includes("channel 3 renamed: '' -> 'In 3'"))).toBe(true)
	})

	it('does not call a transmit friendly name a rename while the device is answering', () => {
		const self = withTxNames()
		// the friendly names reply follows the channel names reply, and supersedes it where set
		markChannelsSettling(self, IP)
		self.devicesData[IP].audioTx![1].friendlyName = 'Left'
		updateChannelChoices(self, IP, 'tx')

		expect(at('info')).toEqual([])
		expect(at('debug').some((text) => text.includes("'01' -> 'Left'"))).toBe(true)
	})

	it('reports the same change as a rename once the device has stopped answering', () => {
		vi.useFakeTimers()
		try {
			const self = withTxNames()
			markChannelsSettling(self, IP)
			// long enough after the query that a name arriving now is somebody renaming a channel
			vi.advanceTimersByTime(60_000)

			self.devicesData[IP].audioTx![1].friendlyName = 'Left'
			updateChannelChoices(self, IP, 'tx')

			expect(at('info').some((text) => text.includes("'01' -> 'Left'"))).toBe(true)
		} finally {
			vi.useRealTimers()
		}
	})

	it('reports a channel count change once the device has stopped answering', () => {
		const self = counted(2)
		deliverPage(self, [
			{ number: 1, name: 'In 1', status: 0 },
			{ number: 2, name: 'In 2', status: 0 },
		])
		captured.length = 0

		self.devicesData[IP].audioRx!.count = 3
		updateChannelChoices(self, IP, 'rx')

		expect(at('info').some((text) => text.includes('channel count changed from 2 to 3'))).toBe(true)
	})
})
