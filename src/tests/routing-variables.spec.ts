import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	cancelCheckVariables,
	cancelUpdateData,
	parseReply,
	updateDeviceChoice,
	type AudioRxChannel,
	type DevicesData,
} from '../api/index.js'
import type DanteInstance from '../main.js'
import { VariablePublisher } from '../variable-publisher.js'
import { CheckVariables, UpdateVariableDefinitions } from '../variables.js'
import { rxReply } from './fake-device.js'
import { ch, ip, name } from './ids.js'

const STAGE = ip('10.0.0.5')
const AMP = ip('10.0.0.6')
const STAGE_NAME = name('Stage Box')
const AMP_NAME = name('Amp')

function devicesData(): DevicesData {
	return {
		[STAGE]: {
			name: name('Stage Box'),
			ports: { ARC: 4440 },
			audioTx: {
				count: 2,
				1: { number: ch(1), name: '01', friendlyName: 'Mic 1' },
				2: { number: ch(2), name: '02' },
			},
			audioRx: { count: 0 },
		},
		[AMP]: {
			name: name('Amp'),
			ports: { ARC: 4440 },
			audioRx: {
				count: 2,
				1: { number: ch(1), name: 'Left', sourceDevice: 'Stage Box', sourceChannel: 'Mic 1', subscriptionStatus: 9 },
				2: { number: ch(2), name: 'Right' },
			},
			videoRx: {
				count: 1,
				1: {
					number: ch(1),
					name: 'HDMI',
					sourceDevice: 'Encoder',
					sourceChannel: 'Cam',
					subscriptionResolved: 1,
					subscriptionActive: 1,
				},
			},
		},
	}
}

function instance(config: Record<string, unknown> = {}) {
	return {
		config: {
			mac: '',
			interval: 1000,
			timeoutInterval: 3000,
			createVariables: ['routing'],
			verbose: false,
			...config,
		},
		devicesData: devicesData(),
		devicesChoices: [
			{ id: AMP_NAME, label: 'Amp' },
			{ id: STAGE_NAME, label: 'Stage Box' },
		],
		rxChannelsChoices: {
			[AMP_NAME]: [
				{ id: ch(1), label: 'Left' },
				{ id: ch(2), label: 'Right' },
			],
		},
		txChannelsChoices: {
			[STAGE_NAME]: [
				{ id: ch(1), label: 'Mic 1' },
				{ id: ch(2), label: '02' },
			],
		},
		videoRxChannelsChoices: { [AMP_NAME]: [{ id: ch(1), label: 'HDMI' }] },
		videoTxChannelsChoices: {},
		setVariableDefinitions: vi.fn(),
		setVariableValues: vi.fn(),
		log: vi.fn(),
	} as unknown as DanteInstance
}

const definitionCalls = (self: DanteInstance) => (self.setVariableDefinitions as ReturnType<typeof vi.fn>).mock.calls
const valueCalls = (self: DanteInstance) => (self.setVariableValues as ReturnType<typeof vi.fn>).mock.calls

describe('VariablePublisher', () => {
	const host = () => ({ setVariableDefinitions: vi.fn(), setVariableValues: vi.fn() })

	it('sends definitions only when they change', () => {
		const target = host()
		const publisher = new VariablePublisher(target)

		expect(publisher.setDefinitions({ a: { name: 'A' }, b: { name: 'B' } } as never)).toBe(true)
		// same set in another order
		expect(publisher.setDefinitions({ b: { name: 'B' }, a: { name: 'A' } } as never)).toBe(false)
		expect(publisher.setDefinitions({ a: { name: 'A renamed' }, b: { name: 'B' } } as never)).toBe(true)
		expect(target.setVariableDefinitions).toHaveBeenCalledTimes(2)
	})

	it('sends only the values that changed, and none for undefined variables', () => {
		const target = host()
		const publisher = new VariablePublisher(target)
		publisher.setDefinitions({ a: { name: 'A' }, b: { name: 'B' } } as never)

		expect(publisher.setValues({ a: 1, b: 2, c: 3 } as never)).toBe(2)
		expect(publisher.setValues({ a: 1, b: 3 } as never)).toBe(1)
		expect(publisher.setValues({ a: 1, b: 3 } as never)).toBe(0)
		expect(target.setVariableValues.mock.calls).toEqual([[{ a: 1, b: 2 }], [{ b: 3 }]])
	})

	it('compares arrays by content', () => {
		const target = host()
		const publisher = new VariablePublisher(target)
		publisher.setDefinitions({ names: { name: 'Names' } } as never)

		publisher.setValues({ names: ['In 1', 'In 2'] } as never)
		publisher.setValues({ names: ['In 1', 'In 2'] } as never)
		publisher.setValues({ names: ['In 1', 'In 3'] } as never)
		expect(target.setVariableValues).toHaveBeenCalledTimes(2)
	})

	it('follows the host: a new definition starts empty, a removed one is forgotten', () => {
		const target = host()
		const publisher = new VariablePublisher(target)
		publisher.setDefinitions({ a: { name: 'A' } } as never)

		// the host already holds '' for a new variable, so sending it again is redundant
		expect(publisher.setValues({ a: '' } as never)).toBe(0)
		publisher.setValues({ a: 'set' } as never)

		publisher.setDefinitions({} as never)
		publisher.setDefinitions({ a: { name: 'A' } } as never)
		// redefined after removal, so the host holds '' again and 'set' must be re-sent
		expect(publisher.setValues({ a: 'set' } as never)).toBe(1)
	})
})

describe('routing variables', () => {
	// keyed by the device name, with characters Companion cannot use in an id replaced
	const amp = 'Amp'
	const stage = 'Stage_Box'
	const keyed = () => instance()

	it('defines one variable per channel, plus the name of each device', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)

		expect(Object.keys(definitionCalls(self)[0][0]).sort()).toEqual(
			[
				`${amp}_device_name`,
				`${amp}_rx_1_name`,
				`${amp}_rx_1_label`,
				`${amp}_rx_1_source`,
				`${amp}_rx_1_status`,
				`${amp}_rx_2_name`,
				`${amp}_rx_2_label`,
				`${amp}_rx_2_source`,
				`${amp}_rx_2_status`,
				`${amp}_rx_video_1_name`,
				`${amp}_rx_video_1_label`,
				`${amp}_rx_video_1_source`,
				`${amp}_rx_video_1_status`,
				`${stage}_device_name`,
				`${stage}_tx_1_name`,
				`${stage}_tx_1_label`,
				`${stage}_tx_2_name`,
				`${stage}_tx_2_label`,
			].sort(),
		)
	})

	it("carries a renamed device's channels to its new name, with nothing re-read", () => {
		const self = keyed()
		updateDeviceChoice(self, AMP, name('Main Amp'))
		UpdateVariableDefinitions(self)
		CheckVariables(self)

		expect(valueCalls(self)[0][0]).toMatchObject({
			Main_Amp_rx_1_source: 'Mic 1@Stage Box',
			Main_Amp_rx_1_status: 'connected',
			Main_Amp_rx_video_1_status: 'connected',
		})
	})

	it("keeps the old name's fields after a rename, so actions stored against it lose nothing", () => {
		const self = keyed()
		updateDeviceChoice(self, AMP, name('Main Amp'))

		expect(self.rxChannelsChoices[AMP_NAME]).toHaveLength(2)
		expect(self.videoRxChannelsChoices[AMP_NAME]).toHaveLength(1)
	})

	it('reads offline for a remembered device, while its source stays as last reported', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)
		CheckVariables(self)

		delete self.devicesData[AMP]
		UpdateVariableDefinitions(self)
		CheckVariables(self)

		expect(valueCalls(self)[1][0]).toEqual({
			[`${amp}_rx_1_status`]: 'offline',
			[`${amp}_rx_2_status`]: 'offline',
			[`${amp}_rx_video_1_status`]: 'offline',
		})
	})

	it("reports a device's own status again once it is back", () => {
		const self = keyed()
		const record = self.devicesData[AMP]
		UpdateVariableDefinitions(self)
		CheckVariables(self)
		delete self.devicesData[AMP]
		CheckVariables(self)

		self.devicesData[AMP] = record
		CheckVariables(self)

		expect(valueCalls(self).at(-1)?.[0]).toMatchObject({ [`${amp}_rx_1_status`]: 'connected' })
	})

	it('keeps the last values of a returning device until each channel is read again', () => {
		const self = keyed()
		const { [AMP]: ampRecord, [STAGE]: stageRecord } = self.devicesData
		UpdateVariableDefinitions(self)
		CheckVariables(self)
		delete self.devicesData[AMP]
		delete self.devicesData[STAGE]
		CheckVariables(self)
		valueCalls(self).length = 0

		// back, with the counts and only the second channel of each read so far
		self.devicesData[AMP] = { ...ampRecord, audioRx: { count: 2, 2: ampRecord.audioRx![2] }, videoRx: undefined }
		self.devicesData[STAGE] = { ...stageRecord, audioTx: { count: 2, 2: stageRecord.audioTx![2] } }
		CheckVariables(self)
		expect(valueCalls(self)).toEqual([[{ [`${amp}_rx_2_status`]: 'not subscribed' }]])

		// the rest arrives: only the statuses move, as nothing changed while it was away
		self.devicesData[AMP] = ampRecord
		self.devicesData[STAGE] = stageRecord
		CheckVariables(self)
		expect(valueCalls(self)[1]).toEqual([
			{ [`${amp}_rx_1_status`]: 'connected', [`${amp}_rx_video_1_status`]: 'connected' },
		])
	})

	it('reads offline for a channel not re-read yet, even when the device was never seen missing', () => {
		const self = keyed()
		const { audioRx } = self.devicesData[AMP]
		UpdateVariableDefinitions(self)
		CheckVariables(self)
		valueCalls(self).length = 0

		// dropped and re-registered between two sweeps, with one receive page and no video reply yet
		self.devicesData[AMP] = { name: AMP_NAME, ports: {}, audioRx: { count: 2, 2: audioRx![2] } }
		CheckVariables(self, AMP, 'rx')

		expect(valueCalls(self)).toEqual([[{ [`${amp}_rx_1_status`]: 'offline', [`${amp}_rx_video_1_status`]: 'offline' }]])
	})

	it('does not call a channel offline while another record of the same device reports it', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)
		CheckVariables(self)
		valueCalls(self).length = 0

		self.devicesData[ip('10.0.0.7')] = { name: AMP_NAME, ports: {} }
		CheckVariables(self)
		CheckVariables(self, ip('10.0.0.7'), 'rx')

		expect(valueCalls(self)).toEqual([])
	})

	it('keeps transmit names when a friendly-names reply comes before the plain names', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)
		CheckVariables(self)
		valueCalls(self).length = 0

		// what that reply leaves for a channel with no friendly name: a record with no plain name yet
		self.devicesData[STAGE].audioTx = { count: 2, 2: { number: ch(2), friendlyName: undefined } }
		CheckVariables(self, STAGE, 'tx')

		expect(valueCalls(self)).toEqual([])
	})

	it('clears a video channel missing from the directory, which arrives whole', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)
		CheckVariables(self)

		self.devicesData[AMP].videoRx = { count: 2, 2: { number: ch(2), name: 'SDI' } }
		CheckVariables(self, AMP, 'rx_video')

		expect(valueCalls(self)[1][0]).toEqual({
			[`${amp}_rx_video_1_name`]: '',
			[`${amp}_rx_video_1_label`]: 'Ch 1',
			[`${amp}_rx_video_1_source`]: '',
			[`${amp}_rx_video_1_status`]: 'not subscribed',
		})
	})

	it('leaves a remembered device alone when only another device changed', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)
		CheckVariables(self)
		delete self.devicesData[AMP]
		valueCalls(self).length = 0

		CheckVariables(self, STAGE, 'tx')

		expect(valueCalls(self)).toEqual([])
	})

	it('publishes sources as channel@device and transmit names as their subscription names', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)
		CheckVariables(self)

		expect(valueCalls(self)[0][0]).toEqual({
			[`${amp}_device_name`]: 'Amp',
			[`${amp}_rx_1_name`]: 'Left',
			[`${amp}_rx_1_label`]: 'Left',
			[`${amp}_rx_1_source`]: 'Mic 1@Stage Box',
			[`${amp}_rx_1_status`]: 'connected',
			[`${amp}_rx_2_name`]: 'Right',
			[`${amp}_rx_2_label`]: 'Right',
			[`${amp}_rx_2_status`]: 'not subscribed',
			[`${amp}_rx_video_1_name`]: 'HDMI',
			[`${amp}_rx_video_1_label`]: 'HDMI',
			[`${amp}_rx_video_1_source`]: 'Cam@Encoder',
			[`${amp}_rx_video_1_status`]: 'connected',
			[`${stage}_device_name`]: 'Stage Box',
			[`${stage}_tx_1_name`]: 'Mic 1',
			[`${stage}_tx_1_label`]: 'Mic 1',
			[`${stage}_tx_2_name`]: '02',
			[`${stage}_tx_2_label`]: '02',
		})
	})

	it('labels placeholder channel names as Ch <n> and keeps the name itself', () => {
		const self = keyed()
		// What a Neutrik NA2-D-LINE reports for an unnamed channel, as both name and friendly name
		self.devicesData[STAGE].audioTx![2] = {
			...self.devicesData[STAGE].audioTx![2],
			name: '02 n/a',
			friendlyName: '02 n/a',
		}
		self.devicesData[AMP].audioRx![2] = { ...self.devicesData[AMP].audioRx![2], name: '' }
		UpdateVariableDefinitions(self)
		CheckVariables(self)

		const values = valueCalls(self)[0][0]
		expect(values[`${stage}_tx_2_name`]).toBe('02 n/a')
		expect(values[`${stage}_tx_2_label`]).toBe('Ch 2')
		expect(values[`${amp}_rx_2_label`]).toBe('Ch 2')
		expect(values[`${stage}_tx_1_label`]).toBe('Mic 1')
	})

	it('sends one value when one subscription changes', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)
		CheckVariables(self)

		self.devicesData[AMP].audioRx![2] = {
			number: ch(2),
			name: 'Right',
			sourceDevice: 'Stage Box',
			sourceChannel: '02',
			subscriptionStatus: 9,
		}
		CheckVariables(self, AMP, 'rx')

		expect(valueCalls(self)[1][0]).toEqual({
			[`${amp}_rx_2_source`]: '02@Stage Box',
			[`${amp}_rx_2_status`]: 'connected',
		})
	})

	it('does not re-send definitions when only a channel is renamed', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)
		self.rxChannelsChoices[AMP_NAME]![0] = { id: ch(1), label: 'Left (FOH)' }
		self.devicesData[AMP].audioRx![1].name = 'Left (FOH)'
		UpdateVariableDefinitions(self)
		CheckVariables(self, AMP, 'rx_names')

		expect(definitionCalls(self)).toHaveLength(1)
		expect(valueCalls(self).at(-1)?.[0]).toMatchObject({ [`${amp}_rx_1_name`]: 'Left (FOH)' })
	})

	it('is skipped for categories that cannot change it', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)
		CheckVariables(self)
		CheckVariables(self, AMP, 'latency')

		expect(valueCalls(self)).toHaveLength(1)
	})

	it('is off unless chosen, and an unset option chooses nothing', () => {
		const self = instance({ createVariables: undefined })
		UpdateVariableDefinitions(self)
		CheckVariables(self)

		expect(definitionCalls(self)[0][0]).toEqual({})
		expect(valueCalls(self)).toEqual([])
	})
})

/**
 * `_status` says whether the subscription `_source` names is actually carrying anything. `_source`
 * follows what the receiver was asked for, so a refused or unresolved route moves it all the same -
 * this is what tells such a route from a working one.
 */
describe('subscription health variables', () => {
	const amp = 'Amp'
	const keyed = () => instance()

	/** Replaces one of Amp's receive channels, as a new rx directory reply would. */
	function setRx(self: DanteInstance, channel: 1 | 2, record: Omit<AudioRxChannel, 'number'>) {
		self.devicesData[AMP].audioRx![channel] = { number: ch(channel), ...record }
	}

	/** Every value published so far, the last one for each id winning - what the host now holds. */
	function published(self: DanteInstance): Record<string, unknown> {
		return Object.assign({}, ...valueCalls(self).map(([values]) => values))
	}

	it('reports a connected route as connected, with its status', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)
		CheckVariables(self)

		expect(published(self)).toMatchObject({
			[`${amp}_rx_1_status`]: 'connected',
		})
	})

	it('reports a refused self-route as not connected, saying why, while _source still names it', () => {
		const self = keyed()
		// as an Ultimo X2 reports a self-route it will not make: the '.' shorthand, status 0x001c
		setRx(self, 2, { name: 'Right', sourceDevice: '.', sourceChannel: 'Left', subscriptionStatus: 0x001c })
		UpdateVariableDefinitions(self)
		CheckVariables(self)

		expect(published(self)).toMatchObject({
			[`${amp}_rx_2_source`]: 'Left@Amp',
			[`${amp}_rx_2_status`]: 'unsupported',
		})
	})

	it('reports an unsubscribed channel as not subscribed', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)
		CheckVariables(self)
		// connect it, then clear it again
		setRx(self, 2, { name: 'Right', sourceDevice: 'Stage Box', sourceChannel: '02', subscriptionStatus: 9 })
		CheckVariables(self, AMP, 'rx')
		setRx(self, 2, { name: 'Right', subscriptionStatus: 0 })
		CheckVariables(self, AMP, 'rx')

		expect(valueCalls(self).at(-1)?.[0]).toEqual({
			[`${amp}_rx_2_source`]: '',
			[`${amp}_rx_2_status`]: 'not subscribed',
		})
	})

	it('reports a status with no name as its code', () => {
		const self = keyed()
		setRx(self, 2, { name: 'Right', sourceDevice: 'Stage Box', sourceChannel: '02', subscriptionStatus: 0x0042 })
		UpdateVariableDefinitions(self)
		CheckVariables(self)

		expect(published(self)).toMatchObject({ [`${amp}_rx_2_status`]: '0x0042' })
	})

	it('follows a pre-patched route to an offline source coming online, sending only that channel', () => {
		const self = keyed()
		// pre-patched: the receiver keeps the name and waits for a transmitter by it to appear
		setRx(self, 1, { name: 'Left', sourceDevice: 'Stage Box', sourceChannel: 'Mic 1', subscriptionStatus: 0x0001 })
		UpdateVariableDefinitions(self)
		CheckVariables(self)
		expect(published(self)).toMatchObject({
			[`${amp}_rx_1_status`]: 'unresolved',
		})

		setRx(self, 1, { name: 'Left', sourceDevice: 'Stage Box', sourceChannel: 'Mic 1', subscriptionStatus: 0x0009 })
		CheckVariables(self, AMP, 'rx')

		// the source did not move, so neither did _source: just the status
		expect(valueCalls(self).at(-1)?.[0]).toEqual({
			[`${amp}_rx_1_status`]: 'connected',
		})
		// a status change is a value change, never a definitions resend
		expect(definitionCalls(self)).toHaveLength(1)
	})

	it('reports a video subscription by whether its source is located, not by signal', () => {
		const self = keyed()
		UpdateVariableDefinitions(self)
		CheckVariables(self)
		expect(published(self)).toMatchObject({
			[`${amp}_rx_video_1_status`]: 'connected',
		})

		// located, but the source sending nothing (Dante Controller's "Subscription is not active"):
		// still connected, as audio is when its transmitter loses its input, so nothing is sent
		const sent = valueCalls(self).length
		self.devicesData[AMP].videoRx![1].subscriptionActive = 0
		CheckVariables(self, AMP, 'rx_video')
		expect(valueCalls(self)).toHaveLength(sent)
		expect(published(self)).toMatchObject({ [`${amp}_rx_video_1_status`]: 'connected' })

		self.devicesData[AMP].videoRx![1].subscriptionResolved = 0
		CheckVariables(self, AMP, 'rx_video')
		expect(valueCalls(self).at(-1)?.[0]).toEqual({ [`${amp}_rx_video_1_status`]: 'unresolved' })
	})
})

describe('subscription health from the device', () => {
	afterEach(() => {
		vi.useRealTimers()
	})

	it('follows a status change in an rx reply, with no crosspoint action involved', () => {
		vi.useFakeTimers()
		const self = Object.assign(instance(), {
			counter: Buffer.from('0000', 'hex'),
			sockets: {},
			debug: false,
			checkFeedbacks: vi.fn(),
			checkFeedbacksById: vi.fn(),
			checkAllFeedbacks: vi.fn(),
			setActionDefinitions: vi.fn(),
			setFeedbackDefinitions: vi.fn(),
			setPresetDefinitions: vi.fn(),
		}) as DanteInstance
		UpdateVariableDefinitions(self)
		CheckVariables(self)

		const deliver = (status: number) => {
			const reply = rxReply([
				{ number: 1, name: 'Left', source: 'Stage Box', channel: 'Mic 1', status },
				{ number: 2, name: 'Right', status: 0 },
			])
			parseReply(self, reply, { address: AMP, family: 'IPv4', port: 4440, size: reply.length })
			vi.advanceTimersByTime(1000)
		}

		// the transmitter went away: same subscription, now unresolved
		deliver(0x0001)
		expect(valueCalls(self).at(-1)?.[0]).toEqual({
			[`Amp_rx_1_status`]: 'unresolved',
		})

		// and back
		deliver(0x0009)
		expect(valueCalls(self).at(-1)?.[0]).toEqual({
			[`Amp_rx_1_status`]: 'connected',
		})
		cancelCheckVariables(self)
		cancelUpdateData(self)
	})
})
